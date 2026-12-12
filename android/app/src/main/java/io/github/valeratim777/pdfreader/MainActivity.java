package io.github.valeratim777.pdfreader;

import android.os.Bundle;
import android.view.KeyEvent;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    // Web code enables this only while a document is open and the user opted in.
    private volatile boolean volumePaging;

    @CapacitorPlugin(name = "ReaderKeys")
    public static class ReaderKeys extends Plugin {
        @PluginMethod
        public void enable(PluginCall call) {
            ((MainActivity) getActivity()).volumePaging = call.getBoolean("on", false);
            call.resolve();
        }
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int key = event.getKeyCode();
        if (volumePaging && getBridge() != null &&
            (key == KeyEvent.KEYCODE_VOLUME_UP || key == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                getBridge().triggerWindowJSEvent(key == KeyEvent.KEYCODE_VOLUME_DOWN ? "readerNext" : "readerPrevious");
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The app's own plugins: installing updates from inside the app; files from and to other apps.
        registerPlugin(UpdaterPlugin.class);
        registerPlugin(FilesPlugin.class);
        registerPlugin(ReaderKeys.class);
        super.onCreate(savedInstanceState);
    }
}
