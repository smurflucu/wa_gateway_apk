package id.nacchu.wagateway;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        // Hanya menyala otomatis kalau aplikasi sudah pernah dibuka dan tidak dimatikan pengguna
        if (App.enabledFile(c).exists()) App.startServer(c);
    }
}
