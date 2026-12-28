package org.rd01.copilot;

public final class ScanWindowTest {
    public static void main(String[] args) {
        ScanWindow limit = new ScanWindow();
        assert limit.take(3_000);
        assert !limit.take(3_001);
        assert !limit.take(22_999);
        assert limit.take(26_000);
        assert limit.take(49_000);
        assert limit.take(91_000);
        assert !limit.take(123_999);
        assert limit.take(124_000);
        assert !limit.take(145_000);
        assert limit.take(147_000);
        System.out.println("PASS foreground discovery spacing and rolling cap across outages");
    }
}
