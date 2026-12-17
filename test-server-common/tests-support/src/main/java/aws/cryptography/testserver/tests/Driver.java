package aws.cryptography.testserver.tests;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.IntConsumer;

/**
 * Sends waves of calls to one object on a language server and records what each call returned and when.
 *
 * <p>A test describes each wave's calls with a {@link Plan}, which gets a {@link Random} made from the seed.
 * A parallel driver starts a wave's calls together, one thread each, and waits for all of them to end.
 * A one-at-a-time driver sends the same calls in list order.
 * The test may change things between waves, such as advancing its {@link TestClock}, but never during one.
 * {@link Checker} then judges the {@link History}.
 *
 * <p>{@value #CONCURRENCY_ENV} sets how many calls a wave has (default {@value #DEFAULT_CONCURRENCY}),
 * and {@value #SEED_ENV} sets the seed. Without one, a test sends the same calls on every run,
 * so a mutation run gets the same answer twice; a fuzz run ({@link Fuzz}) mixes in its seed to send new ones.
 * Every failure names the seed.
 */
public final class Driver {

    public static final String CONCURRENCY_ENV = "TESTSERVER_CONCURRENCY";
    public static final String CONCURRENCY_PROPERTY = "testserver.concurrency";
    public static final String SEED_ENV = "TESTSERVER_STATEFUL_SEED";
    public static final String SEED_PROPERTY = "testserver.statefulSeed";
    public static final int DEFAULT_CONCURRENCY = 8;

    private final long seed;
    private final int callsPerWave;
    private final boolean parallel;
    private final TestClock clock;

    /**
     * @param seed the seed every wave's {@link Random} comes from
     * @param callsPerWave how many calls each wave has
     * @param parallel whether a wave's calls start together, or go one at a time
     * @param clock the clock each call sends, bound to the thread that sends it
     */
    public Driver(long seed, int callsPerWave, boolean parallel, TestClock clock) {
        if (callsPerWave < 1) {
            throw new IllegalArgumentException("a wave needs at least one call, not " + callsPerWave);
        }
        this.seed = seed;
        this.callsPerWave = callsPerWave;
        this.parallel = parallel;
        this.clock = clock;
    }

    /**
     * The driver for {@code testMethod}: parallel unless it is {@link NotConcurrent},
     * with the configured number of calls a wave and the configured or a new seed.
     */
    public static Driver forTest(Method testMethod, TestClock clock) {
        String seed = setting(SEED_PROPERTY, SEED_ENV);
        String concurrency = setting(CONCURRENCY_PROPERTY, CONCURRENCY_ENV);
        long testSeed = (testMethod.getDeclaringClass().getName() + "#" + testMethod.getName()).hashCode();
        Fuzz fuzz = Fuzz.configured();
        return new Driver(
            seed != null ? Long.parseLong(seed) : fuzz.count() > 0 ? fuzz.seed() ^ testSeed : testSeed,
            concurrency == null ? DEFAULT_CONCURRENCY : Integer.parseInt(concurrency),
            !testMethod.isAnnotationPresent(NotConcurrent.class),
            clock);
    }

    public long seed() {
        return seed;
    }

    public int callsPerWave() {
        return callsPerWave;
    }

    public boolean parallel() {
        return parallel;
    }

    public TestClock clock() {
        return clock;
    }

    /** The same driver, sending each wave's calls one at a time. */
    public Driver oneAtATime() {
        return new Driver(seed, callsPerWave, false, clock);
    }

    /** The calls of one wave. */
    @FunctionalInterface
    public interface Plan<O> {
        /** {@code calls} operations for wave {@code wave}, chosen with {@code random}. */
        List<O> wave(int wave, int calls, Random random);
    }

    /** Sends one operation to the language server. */
    @FunctionalInterface
    public interface Call<O, R> {
        R send(O operation) throws Exception;
    }

    /**
     * Run {@code waves} waves.
     * A call that throws is recorded with its error; the run goes on.
     *
     * @param betweenWaves runs after each wave but the last, with that wave's number
     */
    public <O, R> History<O, R> run(int waves, Plan<O> plan, Call<O, R> call, IntConsumer betweenWaves) {
        Random random = new Random(seed);
        List<List<Event<O, R>>> recorded = new ArrayList<>();
        for (int wave = 0; wave < waves; wave++) {
            List<O> operations = plan.wave(wave, callsPerWave, random);
            recorded.add(parallel ? parallelWave(wave, operations, call) : oneAtATimeWave(wave, operations, call));
            if (wave < waves - 1) {
                betweenWaves.accept(wave);
            }
        }
        return new History<>(seed, parallel, recorded);
    }

    private <O, R> List<Event<O, R>> oneAtATimeWave(int wave, List<O> operations, Call<O, R> call) {
        List<Event<O, R>> events = new ArrayList<>();
        for (int i = 0; i < operations.size(); i++) {
            events.add(send(wave, i, operations.get(i), call, null));
        }
        return events;
    }

    private <O, R> List<Event<O, R>> parallelWave(int wave, List<O> operations, Call<O, R> call) {
        ExecutorService threads = Executors.newFixedThreadPool(operations.size());
        // Every thread waits here until all are ready, so the calls start together.
        CyclicBarrier start = new CyclicBarrier(operations.size());
        try {
            List<Future<Event<O, R>>> futures = new ArrayList<>();
            for (int i = 0; i < operations.size(); i++) {
                int index = i;
                futures.add(threads.submit(() -> send(wave, index, operations.get(index), call, start)));
            }
            List<Event<O, R>> events = new ArrayList<>();
            for (Future<Event<O, R>> future : futures) {
                events.add(future.get());
            }
            return events;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("interrupted during wave " + wave, e);
        } catch (ExecutionException e) {
            throw new IllegalStateException("wave " + wave + " could not run", e.getCause());
        } finally {
            threads.shutdownNow();
        }
    }

    private <O, R> Event<O, R> send(int wave, int index, O operation, Call<O, R> call, CyclicBarrier start) {
        try (TestClock.Binding binding = clock.bind()) {
            if (start != null) {
                awaitTogether(start);
            }
            long clockMillis = clock.millis();
            long startMillis = System.currentTimeMillis();
            long startNanos = System.nanoTime();
            R result = null;
            Throwable error = null;
            try {
                result = call.send(operation);
            } catch (Exception | AssertionError e) {
                error = e;
            }
            long endNanos = System.nanoTime();
            long endMillis = System.currentTimeMillis();
            return new Event<>(wave, index, operation, result, error,
                startNanos, endNanos, startMillis, endMillis, clockMillis);
        }
    }

    private static void awaitTogether(CyclicBarrier start) {
        try {
            start.await();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("interrupted before a wave started", e);
        } catch (java.util.concurrent.BrokenBarrierException e) {
            throw new IllegalStateException("another call of the wave failed to start", e);
        }
    }

    private static String setting(String property, String env) {
        String value = System.getProperty(property);
        if (value == null || value.isBlank()) {
            value = System.getenv(env);
        }
        return value == null || value.isBlank() ? null : value.trim();
    }

    /**
     * One call: what was sent, what came back, and when.
     *
     * @param result what the call returned, or null when it threw
     * @param error what the call threw, or null when it returned
     * @param clockMillis the {@link TestClock}'s time, which every call in the wave sent
     */
    public record Event<O, R>(int wave, int index, O operation, R result, Throwable error,
            long startNanos, long endNanos, long startMillis, long endMillis, long clockMillis) {

        /** Whether this call ended before {@code other} started, so any order must put it first. */
        public boolean precedes(Event<?, ?> other) {
            return endNanos < other.startNanos;
        }

        /** The earliest time the call could have taken effect, by the test clock or by the real clock. */
        public long earliestMillis(boolean followsClock) {
            return followsClock ? clockMillis : startMillis;
        }

        /** The latest time the call could have taken effect, by the test clock or by the real clock. */
        public long latestMillis(boolean followsClock) {
            return followsClock ? clockMillis : endMillis;
        }

        @Override
        public String toString() {
            String outcome = error != null ? "threw " + error : "returned " + result;
            return "call " + wave + "." + index + " [" + startMillis + ".." + endMillis + " ms, clock "
                + clockMillis + "] " + operation + " " + outcome;
        }
    }

    /** Every call of a run, wave by wave. */
    public record History<O, R>(long seed, boolean parallel, List<List<Event<O, R>>> waves) {

        public History {
            waves = waves.stream().map(List::copyOf).toList();
        }

        @Override
        public String toString() {
            StringBuilder text = new StringBuilder((parallel ? "parallel" : "one-at-a-time")
                + " run, seed=" + seed + "\n");
            for (List<Event<O, R>> wave : waves) {
                for (Event<O, R> event : wave) {
                    text.append("  ").append(event).append('\n');
                }
            }
            return text.toString();
        }
    }
}
