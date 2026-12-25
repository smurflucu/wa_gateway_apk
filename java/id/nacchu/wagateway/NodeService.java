package id.nacchu.wagateway;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.BroadcastReceiver;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.Process;
import android.system.Os;
import org.json.JSONObject;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.util.Date;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/** Menjalankan Node.js + Baileys di proses terpisah, sebagai foreground service. */
public class NodeService extends Service {
    static final String STOP = "id.nacchu.wagateway.STOP";
    private static final String CHANNEL = "server";
    private static boolean started;
    private static volatile boolean stopping;
    private static FileOutputStream logStream; // disimpan supaya file descriptor tidak ditutup GC
    private PowerManager.WakeLock wake;

    static native int startNode(String[] args);

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int id) {
        startForeground(1, notification("Server sedang menyala"));
        if (intent != null && STOP.equals(intent.getAction())) {
            stopping = true;
            App.enabledFile(this).delete();
            stopForeground(true);
            stopSelf();
            new Handler().postDelayed(new Runnable() { public void run() { Process.killProcess(Process.myPid()); } }, 400);
            return START_NOT_STICKY;
        }
        if (!started) {
            started = true;
            wake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GatewayWA:server");
            wake.setReferenceCounted(false);
            wake.acquire();
            // V8 butuh stack lebih besar dari thread Java biasa
            new Thread(null, new Runnable() { public void run() { runNode(); } }, "node", 8L * 1024 * 1024).start();
            watch();
        }
        return START_STICKY;
    }

    private volatile int level = -1;
    private volatile boolean charging;

    /** Mengirim keadaan baterai ke server, yang memutuskan apakah gateway dijeda. */
    private void sendBattery() {
        if (level < 0) return;
        try {
            JSONObject j = new JSONObject(App.http("POST", "/internal/battery?level=" + level + "&charging=" + (charging ? 1 : 0), "x-internal", App.token(this, "internal")));
            setSleeping(!j.getString("paused").isEmpty());
        } catch (Exception ignored) { } // server belum siap: dikirim ulang oleh thread status
    }

    /** Saat dijeda, HP boleh tidur supaya baterai benar-benar hemat. */
    private synchronized void setSleeping(boolean on) {
        if (on && wake.isHeld()) wake.release();
        else if (!on && !wake.isHeld()) wake.acquire();
    }

    /** Memperbarui notifikasi dan memberi tahu server saat jaringan kembali. */
    private void watch() {
        NetworkRequest req = new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build();
        ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).registerNetworkCallback(req, new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) {
                try { App.http("POST", "/internal/network", "x-internal", App.token(NodeService.this, "internal")); } catch (Exception ignored) { }
            }
        });
        registerReceiver(new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                int scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100), raw = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int now = raw < 0 || scale <= 0 ? -1 : raw * 100 / scale;
                boolean plug = i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
                if (now == level && plug == charging) return;
                level = now;
                charging = plug;
                final PowerManager.WakeLock brief = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "GatewayWA:baterai");
                brief.acquire(10000);
                new Thread(new Runnable() { public void run() { try { sendBattery(); } finally { if (brief.isHeld()) brief.release(); } } }).start();
            }
        }, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        new Thread(new Runnable() { public void run() {
            String last = "";
            while (true) {
                String t = "Server sedang menyala";
                sendBattery();
                try {
                    JSONObject j = new JSONObject(App.http("GET", "/internal/state", "x-internal", App.token(NodeService.this, "internal")));
                    int all = j.getInt("total"), up = j.getInt("connected"), q = j.getInt("queued");
                    t = all == 0 ? "Belum ada nomor WhatsApp" : up == all ? "Terhubung" : up + " dari " + all + " nomor terhubung";
                    if (!j.getString("paused").isEmpty()) t = "Dijeda. " + j.getString("paused");
                    if (q > 0) t += ", " + q + " pesan antre";
                } catch (Exception ignored) { }
                if (!t.equals(last) && !stopping) {
                    last = t;
                    ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(1, notification(t));
                }
                try { Thread.sleep(15000); } catch (InterruptedException e) { return; }
            }
        } }, "status").start();
    }

    private byte[] masterKey(PrintStream log) throws Exception {
        // Seluruh database bergantung pada kunci ini. Keystore kadang gagal sesaat, jadi coba lagi dulu.
        Exception last = null;
        for (int i = 0; i < 6; i++) {
            try { return App.masterKey(this); } catch (Exception e) { last = e; log.println("Kunci belum bisa dibuka: " + e); }
            Thread.sleep(2000);
        }
        boolean lost = last instanceof java.security.UnrecoverableKeyException || last instanceof javax.crypto.AEADBadTagException
                || last instanceof android.security.keystore.KeyPermanentlyInvalidatedException;
        if (!lost) throw last; // service dinyalakan ulang dan mencoba lagi, data tidak disentuh
        log.println("Kunci lama hilang permanen, membuat kunci baru");
        new File(getFilesDir(), "master.bin").delete();
        return App.masterKey(this);
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }

    private void runNode() {
        PrintStream log = null;
        try {
            File logFile = App.logFile(this);
            logStream = new FileOutputStream(logFile, logFile.length() < 512 * 1024);
            log = new PrintStream(logStream, true, "UTF-8");
            log.println("\n=== " + new Date() + " | Android " + Build.VERSION.RELEASE + " | " + Build.MANUFACTURER + " " + Build.MODEL + " | " + Build.SUPPORTED_ABIS[0]);
            logLastExit(log);
            Os.dup2(logStream.getFD(), 1);
            Os.dup2(logStream.getFD(), 2);
            new FileOutputStream(App.enabledFile(this)).close();
            File app = unpack(log);
            Os.setenv("WA_MASTER", hex(masterKey(log)), true);
            Os.setenv("TZ", java.util.TimeZone.getDefault().getID(), true);
            Os.setenv("WA_DATA", App.dataDir(this).getPath(), true);
            Os.setenv("PORT", String.valueOf(App.PORT), true);
            Os.setenv("HOME", getFilesDir().getPath(), true);
            Os.setenv("TMPDIR", getCacheDir().getPath(), true);
            Os.setenv("NODE_ENV", "production", true);
            log.println("Memuat Node.js");
            System.loadLibrary("bridge");
            int code = startNode(new String[] {"node", "--experimental-global-webcrypto", "--no-warnings",
                    new File(app, "server.js").getPath()});
            log.println("Node berhenti dengan kode " + code);
        } catch (Throwable t) {
            if (log != null) t.printStackTrace(log);
            android.util.Log.e("GatewayWA", "Server gagal", t);
        }
        // Node tidak bisa dijalankan dua kali dalam satu proses: matikan proses, Android menyalakan ulang service-nya
        try { Thread.sleep(5000); } catch (InterruptedException ignored) { }
        Process.killProcess(Process.myPid());
    }

    /** Android 11+: mencatat alasan proses server berhenti sebelumnya, termasuk jejak crash native. */
    private void logLastExit(PrintStream log) {
        if (Build.VERSION.SDK_INT < 30) return;
        try {
            Object am = getSystemService(ACTIVITY_SERVICE);
            java.util.List<?> list = (java.util.List<?>) am.getClass().getMethod("getHistoricalProcessExitReasons", String.class, int.class, int.class)
                    .invoke(am, getPackageName(), 0, 8);
            for (Object x : list) {
                Class<?> c = x.getClass();
                if (!String.valueOf(c.getMethod("getProcessName").invoke(x)).endsWith(":node")) continue;
                int reason = (Integer) c.getMethod("getReason").invoke(x);
                log.println("Berhenti sebelumnya: alasan " + reason + ", status " + c.getMethod("getStatus").invoke(x) + ", " + c.getMethod("getDescription").invoke(x));
                java.io.InputStream in = reason == 5 ? (java.io.InputStream) c.getMethod("getTraceInputStream").invoke(x) : null; // 5 = crash native
                if (in != null) {
                    byte[] b = App.readBytes(in);
                    StringBuilder all = new StringBuilder(), word = new StringBuilder();
                    for (int i = 0; i < b.length && all.length() < 6000; i++) {
                        if (b[i] >= 32 && b[i] < 127) word.append((char) b[i]);
                        else { if (word.length() >= 6) all.append(word).append('\n'); word.setLength(0); }
                    }
                    log.println(all);
                }
                return;
            }
        } catch (Exception e) { log.println("Alasan berhenti tidak terbaca: " + e); }
    }

    /** Menyalin kode server dari APK sekali untuk setiap instalasi atau update. */
    private File unpack(PrintStream log) throws Exception {
        long stamp = getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime;
        File dir = new File(getFilesDir(), "app-" + stamp);
        File done = new File(dir, ".done");
        if (done.exists()) return dir;
        File[] old = getFilesDir().listFiles();
        if (old != null) for (File f : old) if (f.getName().startsWith("app-")) delete(f);
        log.println("Menyiapkan file server");
        String root = dir.getCanonicalPath() + File.separator;
        ZipInputStream zip = new ZipInputStream(new BufferedInputStream(getAssets().open("app.zip")));
        try {
            byte[] buf = new byte[65536];
            for (ZipEntry e; (e = zip.getNextEntry()) != null; ) {
                File f = new File(dir, e.getName());
                if (!f.getCanonicalPath().startsWith(root)) throw new IOException("Path tidak sah: " + e.getName());
                if (e.isDirectory()) { f.mkdirs(); continue; }
                f.getParentFile().mkdirs();
                FileOutputStream out = new FileOutputStream(f);
                try { for (int n; (n = zip.read(buf)) > 0; ) out.write(buf, 0, n); } finally { out.close(); }
            }
        } finally { zip.close(); }
        new FileOutputStream(done).close();
        return dir;
    }

    private static void delete(File f) {
        File[] l = f.listFiles();
        if (l != null) for (File c : l) delete(c);
        f.delete();
    }

    @SuppressWarnings("deprecation")
    private Notification notification(String text) {
        Notification.Builder b = new Notification.Builder(this);
        if (Build.VERSION.SDK_INT >= 26) {
            // Dikompilasi dengan android.jar lama, jadi API channel dipanggil lewat reflection
            try {
                Class<?> ch = Class.forName("android.app.NotificationChannel");
                Object channel = ch.getConstructor(String.class, CharSequence.class, int.class).newInstance(CHANNEL, "Status server", 2);
                NotificationManager.class.getMethod("createNotificationChannel", ch).invoke(getSystemService(NOTIFICATION_SERVICE), channel);
                b = Notification.Builder.class.getConstructor(Context.class, String.class).newInstance(this, CHANNEL);
            } catch (Exception e) { android.util.Log.e("GatewayWA", "Channel notifikasi", e); }
        }
        int immutable = 0x04000000; // PendingIntent.FLAG_IMMUTABLE
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), immutable);
        PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, NodeService.class).setAction(STOP), immutable);
        return b.setSmallIcon(R.drawable.notif).setContentTitle("Gateway WA").setContentText(text).setOnlyAlertOnce(true)
                .setContentIntent(open).setOngoing(true).addAction(0, "Hentikan", stop).build();
    }
}
