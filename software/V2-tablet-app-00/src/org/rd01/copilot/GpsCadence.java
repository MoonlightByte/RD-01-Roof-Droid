package org.rd01.copilot;

import org.rd01.link.GpsWire;

/** Slow down only after consecutive, distinct, recent stationary fixes. */
final class GpsCadence {
    private int still;
    private long stamp = Long.MIN_VALUE;
    int next(GpsWire.Sample sample, long now) {
        if (!sample.fresh(now) || now - sample.measuredAt > 2500 ||
                !(sample.fix.speed >= 0 && sample.fix.speed < .5f)) {
            still = 0;
        } else if (stamp != sample.fix.stamp) {
            still = Math.min(3, still + 1);
            stamp = sample.fix.stamp;
        }
        return still >= 3 ? 4000 : 2000;
    }
}
