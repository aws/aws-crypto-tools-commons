package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import aws.cryptography.testserver.tests.Driver.Event;
import aws.cryptography.testserver.tests.Driver.History;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;

class DriverTest {

    private static List<Integer> randomWave(int wave, int calls, java.util.Random random) {
        List<Integer> operations = new ArrayList<>();
        for (int i = 0; i < calls; i++) {
            operations.add(random.nextInt(1000));
        }
        return operations;
    }

    @Test
    void parallelCallsOverlap() {
        // Each call waits until every call of the wave has started, so the wave ends only if they all overlap.
        CountDownLatch started = new CountDownLatch(4);
        Driver driver = new Driver(1, 4, true, TestClock.start());
        History<Integer, Boolean> history = driver.run(1, DriverTest::randomWave, op -> {
            started.countDown();
            return started.await(10, TimeUnit.SECONDS);
        }, wave -> { });
        for (Event<Integer, Boolean> event : history.waves().get(0)) {
            assertEquals(Boolean.TRUE, event.result(), event.toString());
        }
    }

    @Test
    void oneAtATimeCallsDoNotOverlap() {
        Driver driver = new Driver(1, 4, true, TestClock.start()).oneAtATime();
        List<Event<Integer, Integer>> wave = driver.run(1, DriverTest::randomWave, op -> op, w -> { })
            .waves().get(0);
        for (int i = 1; i < wave.size(); i++) {
            assertTrue(wave.get(i - 1).precedes(wave.get(i)));
        }
    }

    @Test
    void sameSeedSendsSameCalls() {
        Driver driver = new Driver(42, 3, false, TestClock.start());
        List<Integer> first = driver.run(2, DriverTest::randomWave, op -> op, w -> { }).waves().stream()
            .flatMap(List::stream).map(Event::operation).toList();
        List<Integer> second = driver.run(2, DriverTest::randomWave, op -> op, w -> { }).waves().stream()
            .flatMap(List::stream).map(Event::operation).toList();
        assertEquals(first, second);
    }

    @Test
    void eachCallSendsTheTestClock() {
        TestClock clock = TestClock.start();
        clock.advance(Duration.ofHours(1));
        Driver driver = new Driver(1, 3, true, clock);
        for (Event<Integer, Long> event : driver.run(1, DriverTest::randomWave,
                op -> TestClock.requestMillis(), w -> { }).waves().get(0)) {
            assertEquals(clock.millis(), event.result());
            assertEquals(clock.millis(), event.clockMillis());
        }
    }

    @Test
    void timeMovesOnlyBetweenWaves() {
        TestClock clock = TestClock.start();
        long startMillis = clock.millis();
        Driver driver = new Driver(1, 2, true, clock);
        History<Integer, Integer> history = driver.run(3, DriverTest::randomWave, op -> op,
            wave -> clock.advance(Duration.ofMinutes(1)));
        for (int wave = 0; wave < 3; wave++) {
            for (Event<Integer, Integer> event : history.waves().get(wave)) {
                assertEquals(startMillis + Duration.ofMinutes(wave).toMillis(), event.clockMillis());
            }
        }
        assertEquals(startMillis + Duration.ofMinutes(2).toMillis(), clock.millis());
    }

    @Test
    void aCallThatThrowsIsRecorded() {
        Driver driver = new Driver(1, 2, true, TestClock.start());
        Driver.Call<Integer, Integer> refuse = op -> {
            throw new IllegalStateException("refused " + op);
        };
        for (Event<Integer, Integer> event : driver.run(1, DriverTest::randomWave, refuse, w -> { }).waves().get(0)) {
            assertNull(event.result());
            assertTrue(event.error() instanceof IllegalStateException);
        }
    }

    @Test
    void notConcurrentTestGetsAOneAtATimeDriver() throws NoSuchMethodException {
        assertFalse(Driver.forTest(DriverTest.class.getDeclaredMethod("notConcurrentFixture"),
            TestClock.start()).parallel());
        assertTrue(Driver.forTest(DriverTest.class.getDeclaredMethod("parallelCallsOverlap"),
            TestClock.start()).parallel());
    }

    @Test
    void aTestSendsTheSameCallsOnEveryRun() throws NoSuchMethodException {
        java.lang.reflect.Method test = DriverTest.class.getDeclaredMethod("parallelCallsOverlap");
        java.lang.reflect.Method other = DriverTest.class.getDeclaredMethod("sameSeedSendsSameCalls");
        assertEquals(Driver.forTest(test, TestClock.start()).seed(), Driver.forTest(test, TestClock.start()).seed());
        assertTrue(Driver.forTest(test, TestClock.start()).seed() != Driver.forTest(other, TestClock.start()).seed());
    }

    @Test
    void aBlockedCallIsWokenByAClockStep() {
        // The server's time: the newest request's clock, as a language server keeps it.
        java.util.concurrent.atomic.AtomicLong serverMillis = new java.util.concurrent.atomic.AtomicLong();
        TestClock clock = TestClock.start();
        long startMillis = clock.millis();
        Driver driver = new Driver(1, 2, true, clock)
            .withClockSteps(Duration.ofSeconds(5), () -> serverMillis.set(TestClock.requestMillis()));
        Driver.Call<Integer, Long> waitForTime = op -> {
            serverMillis.accumulateAndGet(TestClock.requestMillis(), Math::max);
            while (serverMillis.get() < startMillis + 5_000) {
                Thread.sleep(10);
            }
            return serverMillis.get();
        };
        History<Integer, Long> history = driver.run(1, DriverTest::randomWave, waitForTime, w -> { });
        assertEquals(1, history.steps().size());
        assertEquals(startMillis + 5_000, history.steps().get(0).clockMillis());
        for (Event<Integer, Long> event : history.waves().get(0)) {
            assertEquals(startMillis, event.clockMillis());
            assertEquals(startMillis + 5_000, event.clockEndMillis());
        }
    }

    @NotConcurrent(reason = "fixture for notConcurrentTestGetsAOneAtATimeDriver")
    void notConcurrentFixture() {
    }
}
