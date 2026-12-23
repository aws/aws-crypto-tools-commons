package aws.cryptography.testserver.tests;

import java.lang.reflect.Method;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.Set;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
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
 * <p>A language server's clock does not move on its own, so a call that waits for time to pass,
 * such as a storm tracking get waiting for another caller, waits until the test moves the clock.
 * A driver made {@link #withClockSteps} does that: when a call has not returned after {@link #STALL},
 * it advances the clock by one step and sends a request that carries the new time.
 * The history records each step, and each call records the clock when it started and when it returned.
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

    /** How long a driver with clock steps waits for a call before it moves the clock. */
    public static final Duration STALL = Duration.ofSeconds(2);
    /** The most clock steps one wave takes; a wave that needs more is stuck. */
    static final int MAX_STEPS_PER_WAVE = 30;

    private final long seed;
    private final int callsPerWave;
    private final boolean parallel;
    private final TestClock clock;
    /** How far each clock step moves the clock, or null for a driver that never moves it. */
    private final Duration step;
    /** Sends one request that carries the clock's time, so the server sees a step at once. */
    private final Runnable tick;
    /** The test and the server this driver's runs are for, or null outside a test. {@link StatefulRunLog} names each run's file by it. */
    private final Subject subject;
    /**
     * The calls a run sends, as {@code "<wave>.<index>"}, or null for all of them.
     * Each wave's plan still makes every call, so the calls kept are the same ones the seed made.
     */
    private final Set<String> keep;

    /** The history of the last run on each thread, which {@link Checker#check} takes to name each call's lane. */
    private static final ThreadLocal<History<?, ?>> LAST_RUN = new ThreadLocal<>();

    /**
     * @param seed the seed every wave's {@link Random} comes from
     * @param callsPerWave how many calls each wave has
     * @param parallel whether a wave's calls start together, or go one at a time
     * @param clock the clock each call sends, bound to the thread that sends it
     */
    public Driver(long seed, int callsPerWave, boolean parallel, TestClock clock) {
        this(seed, callsPerWave, parallel, clock, null, null, null, null);
    }

    private Driver(long seed, int callsPerWave, boolean parallel, TestClock clock, Duration step, Runnable tick,
            Subject subject, Set<String> keep) {
        if (callsPerWave < 1) {
            throw new IllegalArgumentException("a wave needs at least one call, not " + callsPerWave);
        }
        this.seed = seed;
        this.callsPerWave = callsPerWave;
        this.parallel = parallel;
        this.clock = clock;
        this.step = step;
        this.tick = tick;
        this.subject = subject;
        this.keep = keep == null ? null : Set.copyOf(keep);
    }

    /**
     * The same driver, moving the clock by {@code step} whenever a call has not returned after {@link #STALL}.
     * {@code tick} sends one request, with the clock bound to its thread, so the server applies the new time at once.
     */
    public Driver withClockSteps(Duration step, Runnable tick) {
        return new Driver(seed, callsPerWave, parallel, clock, step, tick, subject, keep);
    }

    /** The same driver, sending only the calls in {@code keep}, each named {@code "<wave>.<index>"}. */
    public Driver keeping(Set<String> keep) {
        return new Driver(seed, callsPerWave, parallel, clock, step, tick, subject, keep);
    }

    /**
     * The driver for {@code testMethod} on {@code target}, as {@link #forTest(Method, TestClock)} makes it.
     * {@link StatefulRunLog} writes each of its runs to a file named by the test and the server.
     */
    public static Driver forTest(Method testMethod, TestClock clock, LanguageServerTarget target) {
        Driver driver = forTest(testMethod, clock);
        Subject subject = new Subject(testMethod.getDeclaringClass().getName(), testMethod.getName(), target.label());
        return new Driver(driver.seed, driver.callsPerWave, driver.parallel, clock, null, null, subject, null);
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

    /** The test and server of this driver's runs, or null. */
    public Subject subject() {
        return subject;
    }

    /** The calls a run sends, or null for all of them. */
    public Set<String> keep() {
        return keep;
    }

    /** The same driver, sending each wave's calls one at a time. */
    public Driver oneAtATime() {
        return new Driver(seed, callsPerWave, false, clock, step, tick, subject, keep);
    }

    /** The history of the last run on this thread, or null, and forget it. */
    static History<?, ?> takeLastRun() {
        History<?, ?> last = LAST_RUN.get();
        LAST_RUN.remove();
        return last;
    }

    /** A test method, by its class and name, and the label of the server it runs on, like {@code rust-v1}. */
    public record Subject(String testClass, String testMethod, String language) {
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
        List<ClockStep> steps = new ArrayList<>();
        ExecutorService threads = Executors.newCachedThreadPool();
        try {
            for (int wave = 0; wave < waves; wave++) {
                List<O> operations = plan.wave(wave, callsPerWave, random);
                recorded.add(runWave(threads, wave, operations, call, steps));
                if (wave < waves - 1) {
                    betweenWaves.accept(wave);
                }
            }
        } finally {
            threads.shutdownNow();
        }
        History<O, R> history = new History<>(seed, parallel, recorded, steps);
        LAST_RUN.set(history);
        return history;
    }

    /** Send a wave's calls, together or one at a time, and move the clock while one is blocked. */
    private <O, R> List<Event<O, R>> runWave(ExecutorService threads, int wave, List<O> operations,
            Call<O, R> call, List<ClockStep> steps) {
        List<Event<O, R>> events = new ArrayList<>();
        // A call keeps its index in the plan when the driver leaves out others, so it is the same call.
        List<Integer> sent = new ArrayList<>();
        for (int i = 0; i < operations.size(); i++) {
            if (keep == null || keep.contains(wave + "." + i)) {
                sent.add(i);
            }
        }
        if (sent.isEmpty()) {
            return events;
        }
        int[] stepsTaken = {0};
        if (parallel) {
            // Every thread waits here until all are ready, so the calls start together.
            CyclicBarrier start = new CyclicBarrier(sent.size());
            List<Future<Event<O, R>>> futures = new ArrayList<>();
            for (int index : sent) {
                futures.add(threads.submit(() -> send(wave, index, operations.get(index), call, start)));
            }
            for (Future<Event<O, R>> future : futures) {
                events.add(await(future, wave, steps, stepsTaken));
            }
        } else {
            for (int index : sent) {
                events.add(await(threads.submit(() -> send(wave, index, operations.get(index), call, null)),
                    wave, steps, stepsTaken));
            }
        }
        return events;
    }

    /** The call's event. A driver with clock steps moves the clock each time the call is still blocked after {@link #STALL}. */
    private <O, R> Event<O, R> await(Future<Event<O, R>> future, int wave, List<ClockStep> steps, int[] stepsTaken) {
        try {
            while (true) {
                if (step == null) {
                    return future.get();
                }
                try {
                    return future.get(STALL.toMillis(), TimeUnit.MILLISECONDS);
                } catch (TimeoutException blocked) {
                    if (++stepsTaken[0] > MAX_STEPS_PER_WAVE) {
                        future.cancel(true);
                        throw new IllegalStateException("wave " + wave + " is still blocked after "
                            + MAX_STEPS_PER_WAVE + " clock steps of " + step);
                    }
                    clock.advance(step);
                    long sentNanos = System.nanoTime();
                    try (TestClock.Binding binding = clock.bind()) {
                        tick.run();
                    }
                    steps.add(new ClockStep(wave, sentNanos, clock.millis()));
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("interrupted during wave " + wave, e);
        } catch (ExecutionException e) {
            throw new IllegalStateException("wave " + wave + " could not run", e.getCause());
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
                startNanos, endNanos, startMillis, endMillis, clockMillis, clock.millis());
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
     * @param clockMillis the {@link TestClock}'s time when the call started
     * @param clockEndMillis the {@link TestClock}'s time when the call returned,
     *     later than {@code clockMillis} only when a clock step moved it while the call was blocked
     */
    public record Event<O, R>(int wave, int index, O operation, R result, Throwable error,
            long startNanos, long endNanos, long startMillis, long endMillis, long clockMillis,
            long clockEndMillis) {

        /** A call that no clock step moved under. */
        public Event(int wave, int index, O operation, R result, Throwable error,
                long startNanos, long endNanos, long startMillis, long endMillis, long clockMillis) {
            this(wave, index, operation, result, error, startNanos, endNanos, startMillis, endMillis,
                clockMillis, clockMillis);
        }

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
            return followsClock ? clockEndMillis : endMillis;
        }

        @Override
        public String toString() {
            String outcome = error != null ? "threw " + error : "returned " + result;
            String clocks = clockEndMillis == clockMillis ? "" + clockMillis : clockMillis + ".." + clockEndMillis;
            return "call " + wave + "." + index + " [" + startMillis + ".." + endMillis + " ms, clock "
                + clocks + "] " + operation + " " + outcome;
        }
    }

    /** During {@code wave}, the driver moved the clock to {@code clockMillis}, and sent it at {@code sentNanos}. */
    public record ClockStep(int wave, long sentNanos, long clockMillis) {
    }

    /** Every call of a run, wave by wave, and every clock step the driver took during a wave. */
    public record History<O, R>(long seed, boolean parallel, List<List<Event<O, R>>> waves, List<ClockStep> steps) {

        public History {
            waves = waves.stream().map(List::copyOf).toList();
            steps = List.copyOf(steps);
        }

        /** A history with no clock steps. */
        public History(long seed, boolean parallel, List<List<Event<O, R>>> waves) {
            this(seed, parallel, waves, List.of());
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
            for (ClockStep clockStep : steps) {
                text.append("  clock step in wave ").append(clockStep.wave())
                    .append(" to ").append(clockStep.clockMillis()).append('\n');
            }
            return text.toString();
        }
    }
}
