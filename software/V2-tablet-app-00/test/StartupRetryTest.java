package org.rd01.copilot;

public final class StartupRetryTest {
    public static void main(String[] args) {
        StartupRetry retry = new StartupRetry();
        assert retry.delay(123400) == 4000;
        assert retry.delay(183399) == 4000;
        assert retry.delay(183400) == 12000;
        assert retry.delay(900000) == 12000;
        retry.reset();
        assert retry.delay(900001) == 4000;
        System.out.println("PASS cold-start retry timing and reset");
    }
}
