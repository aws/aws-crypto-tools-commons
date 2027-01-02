package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.Test;

class ClockStepsTest {

    @Test
    void aBlockedCallIsWokenByAClockStep() {
        // The server's time: the newest request's clock, as a language server keeps it.
        AtomicLong serverMillis = new AtomicLong();
        TestClock clock = TestClock.start();
        long startMillis = clock.millis();
        ClockSteps steps = new ClockSteps(clock, Duration.ofSeconds(1),
            () -> serverMillis.set(TestClock.requestMillis()));
        long woken = steps.run(() -> {
            serverMillis.set(TestClock.requestMillis());
            while (serverMillis.get() < startMillis + 1_000) {
                Thread.sleep(10);
            }
            return serverMillis.get();
        });
        assertEquals(startMillis + 1_000, woken);
        assertEquals(List.of(startMillis + 1_000), steps.steps());
    }

    @Test
    void aCallThatReturnsAtOnceTakesNoStep() {
        TestClock clock = TestClock.start();
        ClockSteps steps = new ClockSteps(clock, Duration.ofSeconds(1), () -> { });
        assertEquals(clock.millis(), steps.run(TestClock::requestMillis));
        assertTrue(steps.steps().isEmpty());
    }

    @Test
    void aCallThatThrowsThrowsTheSameError() {
        ClockSteps steps = new ClockSteps(TestClock.start(), Duration.ofSeconds(1), () -> { });
        IllegalArgumentException thrown = assertThrows(IllegalArgumentException.class,
            () -> steps.run(() -> {
                throw new IllegalArgumentException("refused");
            }));
        assertEquals("refused", thrown.getMessage());
    }
}
