package id.nacchu.wagateway;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PersistableBundle;
import android.os.PowerManager;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import android.provider.Settings;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.OutputStream;
import org.json.JSONObject;

public class MainActivity extends Activity {
    private static final String BASE = App.BASE;
    private static final int SAVE = 11, OPEN = 12, CONTACT = 13, UNLOCK = 14, FILES = 15;
    private ValueCallback<Uri[]> chooser; // halaman menunggu gambar yang dipilih
    private volatile String pending; // isi file yang menunggu lokasi simpan
    private WebView web;
    private LinearLayout splash;
    private TextView info;
    private Button share;
    private volatile boolean alive, loaded;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        alive = true;
        applyPrivacy();
        FrameLayout root = new FrameLayout(this);
        root.setFilterTouchesWhenObscured(true); // sentuhan ditolak kalau tertutup jendela aplikasi lain
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.addJavascriptInterface(new Bridge(), "HP");
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = cb;
                try {
                    startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"), FILES);
                } catch (Exception e) { chooser = null; toast("Galeri tidak bisa dibuka"); return false; }
                return true;
            }
        }); // supaya dialog konfirmasi muncul
        web.setWebViewClient(new WebViewClient() {
            // Halaman luar tidak boleh dibuka di sini karena punya akses ke jembatan "HP"
            @SuppressWarnings("deprecation")
            @Override public boolean shouldOverrideUrlLoading(WebView v, String url) { return !url.startsWith(BASE + "/"); }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) { loaded = false; showSplash(); waitForServer(); }
            }
        });
        web.setVisibility(View.INVISIBLE);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        root.addView(buildSplash(), new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 1);
        waitForServer();
    }

    /** Isi chat tidak tampil di daftar aplikasi terbaru, dan jendela melayang aplikasi lain disembunyikan. */
    private void applyPrivacy() {
        boolean hide = getPreferences(MODE_PRIVATE).getBoolean("secure", false);
        getWindow().setFlags(hide ? WindowManager.LayoutParams.FLAG_SECURE : 0, WindowManager.LayoutParams.FLAG_SECURE);
        try { if (Build.VERSION.SDK_INT >= 33) Activity.class.getMethod("setRecentsScreenshotEnabled", boolean.class).invoke(this, false); } catch (Exception ignored) { }
        try { if (Build.VERSION.SDK_INT >= 31) Window.class.getMethod("setHideOverlayWindows", boolean.class).invoke(getWindow(), true); } catch (Exception ignored) { }
    }

    @Override protected void onStart() { super.onStart(); App.startServer(this); }
    @Override protected void onDestroy() { alive = false; web.destroy(); super.onDestroy(); }

    private View buildSplash() {
        int p = (int) (24 * getResources().getDisplayMetrics().density);
        splash = new LinearLayout(this);
        splash.setOrientation(LinearLayout.VERTICAL);
        splash.setGravity(Gravity.CENTER);
        splash.setPadding(p, p, p, p);
        splash.setBackgroundColor(0xff16245c);
        TextView t = new TextView(this);
        t.setText("Gateway WA");
        t.setTextSize(26);
        t.setTextColor(0xffffffff);
        info = new TextView(this);
        info.setText("Menyalakan server…");
        info.setTextSize(16);
        info.setTextColor(0xffd5ddff);
        info.setPadding(0, p / 2, 0, p);
        share = new Button(this);
        share.setText("Bagikan log");
        share.setVisibility(View.GONE);
        share.setOnClickListener(new View.OnClickListener() { public void onClick(View v) { shareLog(); } });
        splash.addView(t, new LinearLayout.LayoutParams(-2, -2));
        splash.addView(info, new LinearLayout.LayoutParams(-2, -2));
        splash.addView(share, new LinearLayout.LayoutParams(-2, -2));
        return splash;
    }

    private void showSplash() { web.setVisibility(View.INVISIBLE); splash.setVisibility(View.VISIBLE); }

    private void waitForServer() {
        new Thread(new Runnable() { public void run() {
            for (int i = 0; alive && !loaded; i++) {
                final String key = App.token(MainActivity.this, "app");
                if (!key.isEmpty() && ready()) {
                    loaded = true;
                    runOnUiThread(new Runnable() { public void run() {
                        if (!alive) return;
                        web.loadUrl(BASE + "/#t=" + key);
                        web.setVisibility(View.VISIBLE);
                        splash.setVisibility(View.GONE);
                    } });
                    return;
                }
                if (i == 60) runOnUiThread(new Runnable() { public void run() {
                    info.setText("Server belum menyala. Bagikan log supaya penyebabnya bisa dicek.");
                    share.setVisibility(View.VISIBLE);
                } });
                try { Thread.sleep(500); } catch (InterruptedException e) { return; }
            }
        } }).start();
    }

    private boolean ready() {
        try { return App.call(this, "GET", "/ui/status", "app").contains("\"setup\""); } catch (Exception e) { return false; }
    }

    private void js(final String fn, final String... args) {
        final StringBuilder b = new StringBuilder("window." + fn + "&&" + fn + "(");
        for (int i = 0; i < args.length; i++) b.append(i > 0 ? "," : "").append(JSONObject.quote(args[i]).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"));
        runOnUiThread(new Runnable() { public void run() { if (alive) web.evaluateJavascript(b + ")", null); } });
    }

    @Override protected void onActivityResult(final int code, int result, final Intent data) {
        if (code == FILES) {
            if (chooser != null) chooser.onReceiveValue(result == RESULT_OK && data != null && data.getData() != null ? new Uri[] {data.getData()} : null);
            chooser = null;
            return;
        }
        if (code == UNLOCK) { if (result == RESULT_OK) unlock(); return; }
        if (result != RESULT_OK || data == null || data.getData() == null) { if (code == SAVE) js("saved"); return; }
        final Uri uri = data.getData();
        if (code == CONTACT) {
            Cursor c = getContentResolver().query(uri, new String[] {Phone.DISPLAY_NAME, Phone.NUMBER}, null, null, null);
            try { if (c != null && c.moveToFirst()) js("onContact", String.valueOf(c.getString(0)), String.valueOf(c.getString(1))); } finally { if (c != null) c.close(); }
            return;
        }
        new Thread(new Runnable() { public void run() {
            try {
                if (code == SAVE) {
                    OutputStream o = getContentResolver().openOutputStream(uri);
                    try { o.write(pending.getBytes("UTF-8")); } finally { o.close(); }
                    pending = null;
                    js("saved", "1");
                } else js("onFile", new String(App.readBytes(getContentResolver().openInputStream(uri)), "UTF-8"));
            } catch (Exception e) { toast("File tidak bisa dibuka: " + e.getMessage()); }
        } }).start();
    }

    private void unlock() {
        new Thread(new Runnable() { public void run() {
            try { js("onUnlock", App.call(MainActivity.this, "POST", "/internal/unlock", "internal")); }
            catch (Exception e) { toast("Server belum menyala"); }
        } }).start();
    }

    private void toast(final String s) {
        runOnUiThread(new Runnable() { public void run() { Toast.makeText(MainActivity.this, s, Toast.LENGTH_LONG).show(); } });
    }

    private void launch(final Intent i, final int code) {
        runOnUiThread(new Runnable() { public void run() {
            try { startActivityForResult(i, code); } catch (Exception e) { toast("Fitur ini tidak tersedia di HP ini"); }
        } });
    }

    private void shareLog() {
        String log = App.readTail(App.logFile(this), 30000);
        Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, log.isEmpty() ? "Log kosong" : log);
        startActivity(Intent.createChooser(i, "Bagikan log"));
    }

    @Override public void onBackPressed() {
        if (!loaded) { moveTaskToBack(true); return; }
        web.evaluateJavascript("window.appBack?appBack():false", new ValueCallback<String>() {
            public void onReceiveValue(String v) { if (!"true".equals(v)) moveTaskToBack(true); }
        });
    }

    private class Bridge {
        @JavascriptInterface public void copy(String text) {
            ClipData d = ClipData.newPlainText("Gateway WA", text);
            try { // Android 13 ke atas: isi yang disalin tidak ditampilkan di pratinjau papan klip
                PersistableBundle x = new PersistableBundle();
                x.putBoolean("android.content.extra.IS_SENSITIVE", true);
                if (Build.VERSION.SDK_INT >= 24) d.getDescription().getClass().getMethod("setExtras", PersistableBundle.class).invoke(d.getDescription(), x);
            } catch (Exception ignored) { }
            ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(d);
        }
        @JavascriptInterface public void openWhatsApp() {
            Intent i = getPackageManager().getLaunchIntentForPackage("com.whatsapp");
            if (i == null) i = getPackageManager().getLaunchIntentForPackage("com.whatsapp.w4b");
            if (i != null) startActivity(i); else toast("WhatsApp tidak ditemukan di HP ini");
        }
        @JavascriptInterface public boolean batteryOk() {
            return ((PowerManager) getSystemService(POWER_SERVICE)).isIgnoringBatteryOptimizations(getPackageName());
        }
        @JavascriptInterface public void battery() {
            try {
                startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
            } catch (Exception e) { toast("Buka Setelan > Aplikasi > Gateway WA > Baterai"); }
        }
        @JavascriptInterface public void batterySettings() {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
                    toast("Pilih menu Baterai di halaman ini");
                } catch (Exception e) { toast("Buka Setelan > Aplikasi > Gateway WA > Baterai"); }
            } });
        }
        @JavascriptInterface public void shareLog() {
            runOnUiThread(new Runnable() { public void run() { MainActivity.this.shareLog(); } });
        }
        @JavascriptInterface public boolean isSecure() { return getPreferences(MODE_PRIVATE).getBoolean("secure", false); }
        @JavascriptInterface public void secure(final boolean on) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("secure", on).apply();
            runOnUiThread(new Runnable() { public void run() { applyPrivacy(); } });
        }
        @JavascriptInterface public boolean hasLock() { return ((KeyguardManager) getSystemService(KEYGUARD_SERVICE)).isDeviceSecure(); }
        @SuppressWarnings("deprecation")
        @JavascriptInterface public void unlock() {
            Intent i = ((KeyguardManager) getSystemService(KEYGUARD_SERVICE)).createConfirmDeviceCredentialIntent("Gateway WA", "Buka dengan sidik jari atau kunci layar");
            if (i == null) toast("Pasang kunci layar di HP dulu"); else launch(i, UNLOCK);
        }
        @JavascriptInterface public void saveFile(String name, String mime, String text) {
            pending = text;
            launch(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(mime).putExtra(Intent.EXTRA_TITLE, name), SAVE);
        }
        @JavascriptInterface public void openFile() { launch(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), OPEN); }
        @JavascriptInterface public void pickContact() { launch(new Intent(Intent.ACTION_PICK, Phone.CONTENT_URI), CONTACT); }
    }
}
