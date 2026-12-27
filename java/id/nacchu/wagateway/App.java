package id.nacchu.wagateway;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Hal yang dipakai bersama oleh proses tampilan dan proses server. */
final class App {
    static final int PORT = 8787;
    static final String BASE = "http://127.0.0.1:" + PORT;

    static File dataDir(Context c) { return new File(c.getFilesDir(), "data"); }
    static File logFile(Context c) { return new File(c.getFilesDir(), "server.log"); }
    static File enabledFile(Context c) { return new File(c.getFilesDir(), "enabled"); }
    static String token(Context c, String name) { return readTail(new File(dataDir(c), name + "-token.txt"), 200).trim(); }

    static void startServer(Context c) {
        Intent i = new Intent(c, NodeService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) Context.class.getMethod("startForegroundService", Intent.class).invoke(c, i);
            else c.startService(i);
        } catch (Exception e) {
            android.util.Log.e("GatewayWA", "Gagal menyalakan service", e);
        }
    }

    /** Kunci induk database: acak, dan hanya bisa dibuka oleh Android Keystore di HP ini. */
    static byte[] masterKey(Context c) throws Exception {
        File f = new File(c.getFilesDir(), "master.bin");
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        if (f.exists()) {
            if (!ks.containsAlias("gateway")) throw new java.security.UnrecoverableKeyException("kunci tidak ada di Keystore");
            byte[] b = readBytes(new FileInputStream(f));
            cipher.init(Cipher.DECRYPT_MODE, (SecretKey) ks.getKey("gateway", null), new GCMParameterSpec(128, b, 0, 12));
            return cipher.doFinal(b, 12, b.length - 12);
        }
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder("gateway", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        cipher.init(Cipher.ENCRYPT_MODE, g.generateKey());
        byte[] key = new byte[32];
        new SecureRandom().nextBytes(key);
        byte[] iv = cipher.getIV(), enc = cipher.doFinal(key), all = Arrays.copyOf(iv, iv.length + enc.length);
        System.arraycopy(enc, 0, all, iv.length, enc.length);
        File tmp = new File(c.getFilesDir(), "master.tmp");
        FileOutputStream o = new FileOutputStream(tmp);
        try { o.write(all); o.getFD().sync(); } finally { o.close(); }
        if (!tmp.renameTo(f)) throw new IOException("Kunci tidak bisa disimpan");
        return key;
    }

    /**
     * Memastikan yang menjawab di port ini benar server kita. Aplikasi lain di HP bisa saja menempati port yang sama
     * untuk mencuri token atau menampilkan halaman login palsu.
     */
    static void verify(Context c) throws IOException {
        String secret = token(c, "internal");
        if (secret.isEmpty()) throw new IOException("Server belum siap");
        byte[] n = new byte[32];
        new SecureRandom().nextBytes(n);
        String nonce = hex(n), proof = http("GET", "/hello?n=" + nonce, "x-hello", "1").trim();
        try {
            javax.crypto.Mac m = javax.crypto.Mac.getInstance("HmacSHA256");
            m.init(new javax.crypto.spec.SecretKeySpec(secret.getBytes("UTF-8"), "HmacSHA256"));
            String want = hex(m.doFinal(("hello:" + nonce).getBytes("UTF-8")));
            if (!java.security.MessageDigest.isEqual(want.getBytes("UTF-8"), proof.getBytes("UTF-8"))) throw new IOException("Port " + PORT + " dipakai aplikasi lain");
        } catch (java.security.GeneralSecurityException e) { throw new IOException(e.toString()); }
    }

    /** Permintaan bertoken: tokennya baru dikirim setelah server terbukti asli. */
    static String call(Context c, String method, String path, String name) throws IOException {
        verify(c);
        return http(method, path, "app".equals(name) ? "x-app-token" : "x-internal", token(c, name));
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }

    private static String http(String method, String path, String header, String value) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(BASE + path).openConnection(java.net.Proxy.NO_PROXY);
        try {
            c.setRequestMethod(method);
            c.setConnectTimeout(1500);
            c.setReadTimeout(5000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty(header, value);
            int code = c.getResponseCode();
            return new String(readBytes(code < 400 ? c.getInputStream() : c.getErrorStream()), "UTF-8");
        } finally { c.disconnect(); }
    }

    static String readTail(File f, int max) {
        try {
            RandomAccessFile r = new RandomAccessFile(f, "r");
            try {
                long start = Math.max(0, r.length() - max);
                byte[] b = new byte[(int) (r.length() - start)];
                r.seek(start);
                r.readFully(b);
                return new String(b, "UTF-8");
            } finally { r.close(); }
        } catch (IOException e) { return ""; }
    }

    static byte[] readBytes(InputStream in) throws IOException {
        try {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            for (int n; (n = in.read(b)) > 0; ) {
                o.write(b, 0, n);
                if (o.size() > 8 * 1024 * 1024) throw new IOException("File terlalu besar");
            }
            return o.toByteArray();
        } finally { in.close(); }
    }

    private App() { }
}
