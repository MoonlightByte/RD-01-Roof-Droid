package org.rd01.copilot;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Handler;
import android.os.SystemClock;

/** The foreground tablet reports illuminance only. No storage or location access. */
final class CabinLight {
    private final Handler ui;
    private SensorManager manager;
    private Sensor sensor;
    private SensorEventListener listener;
    private volatile int latest = -1;
    private volatile long at;

    CabinLight(Handler ui) { this.ui = ui; }

    void start(Context context) {
        stop();
        manager = (SensorManager) context.getSystemService(Context.SENSOR_SERVICE);
        if (manager == null) return;
        sensor = manager.getDefaultSensor(Sensor.TYPE_LIGHT);
        if (sensor != null) subscribe();
    }

    private final Runnable refresh = this::subscribe;

    private void subscribe() {
        if (listener != null) manager.unregisterListener(listener);
        listener = new SensorEventListener() {
            @Override public void onAccuracyChanged(Sensor s, int accuracy) { }
            @Override public void onSensorChanged(SensorEvent event) {
                if (listener != this || event.sensor != sensor || event.values.length == 0) return;
                float lux = event.values[0];
                latest = Float.isFinite(lux) && lux >= 0 && lux <= 200000 ? Math.round(lux) : -1;
                at = event.timestamp / 1000000L;
            }
        };
        // On-change sensors may stay quiet in constant light. Request a
        // fresh initial value periodically and expire a silent subscription.
        if (manager.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_NORMAL, ui)) {
            ui.postDelayed(refresh, 20000);
        } else {
            listener = null;
            latest = -1;
        }
    }

    int lux() {
        long age = SystemClock.elapsedRealtime() - at;
        return age >= 0 && age < 25000 ? latest : -1;
    }

    void stop() {
        ui.removeCallbacks(refresh);
        if (listener != null) manager.unregisterListener(listener);
        listener = null;
        latest = -1;
    }
}
