package lab.trim;
import android.app.*;
import android.content.*;
import android.os.*;
import java.util.*;

public final class ServiceFixture extends Activity {
    public static final class Endpoint extends Service {
        public IBinder onBind(Intent intent) {
            Binder binder = new Binder();
            binder.attachInterface(null, getPackageName());
            return binder;
        }
    }

    private void finishTest(String result) {
        android.util.Log.i("TrimBinding", getIntent().getStringExtra("token")+" "+result);
        finish();
    }

    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String action = getIntent().getStringExtra("query");
        if (action == null || !action.matches("lab[.]trim[.](SHARED|SOLE|BACK)")) { finish(); return; }
        Intent query = new Intent(action);
        TreeSet<String> candidates = new TreeSet<>();
        for (android.content.pm.ResolveInfo entry : getPackageManager().queryIntentServices(query,0)) {
            String name = entry.serviceInfo.packageName;
            if (name.startsWith("lab.trim.")) candidates.add(name);
        }
        if (candidates.isEmpty()) {
            finishTest(getIntent().getBooleanExtra("optional",false) ? "fallback" : "missing");
            return;
        }
        query.setPackage(candidates.first());
        boolean bound = bindService(query, new ServiceConnection(){
            public void onServiceConnected(ComponentName component, IBinder service) {
                try { finishTest(service.getInterfaceDescriptor()); }
                catch(RemoteException e) { finishTest("error"); }
                finally { unbindService(this); }
            }
            public void onServiceDisconnected(ComponentName name) {}
        }, BIND_AUTO_CREATE);
        if (!bound) finishTest("denied");
    }
}
