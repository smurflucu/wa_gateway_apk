package id.nacchu.wagateway;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        String a = i.getAction(); // aplikasi lain bisa mengirim intent langsung ke penerima ini
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        // Hanya menyala otomatis kalau aplikasi sudah pernah dibuka dan tidak dimatikan pengguna
        if (App.enabledFile(c).exists()) App.startServer(c);
    }
}
