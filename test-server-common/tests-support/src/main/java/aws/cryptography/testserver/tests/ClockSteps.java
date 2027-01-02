package aws.cryptography.testserver.tests;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Runs one call that may wait for time to pass, and moves the {@link TestClock} while it waits.
 *
 * <p>A language server's clock does not move on its own, so a call that waits for time to pass,
 * such as a hierarchical keyring get waiting for another caller to fetch a branch key,
 * waits until the test moves the clock.
 * When the call has not returned after {@link Driver#STALL}, this advances the clock by one step
 * and sends a request that carries the new time, until the call returns.
 */
public final class ClockSteps {

    private final TestClock clock;
    private final Duration step;
    private final Runnable tick;
    private final List<Long> steps = new ArrayList<>();

    /**
     * @param clock the clock the call sends, bound to the thread that sends it
     * @param step how far each step moves the clock
     * @param tick sends one request, with the clock bound to its thread, so the server applies the new time at once
     */
    public ClockSteps(TestClock clock, Duration step, Runnable tick) {
        this.clock = clock;
        this.step = step;
        this.tick = tick;
    }

    /** Run {@code call} with the clock bound, moving the clock while it is blocked, and return what it returns. */
    public <T> T run(Callable<T> call) {
        ExecutorService thread = Executors.newSingleThreadExecutor();
        try {
            Future<T> future = thread.submit(() -> {
                try (TestClock.Binding binding = clock.bind()) {
                    return call.call();
                }
            });
            while (true) {
                try {
                    return future.get(Driver.STALL.toMillis(), TimeUnit.MILLISECONDS);
                } catch (TimeoutException blocked) {
                    if (steps.size() >= Driver.MAX_STEPS_PER_WAVE) {
                        future.cancel(true);
                        throw new IllegalStateException("the call is still blocked after " + steps.size()
                            + " clock steps of " + step + "; clock steps: " + steps);
                    }
                    clock.advance(step);
                    try (TestClock.Binding binding = clock.bind()) {
                        tick.run();
                    }
                    steps.add(clock.millis());
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("interrupted while the call was blocked", e);
        } catch (ExecutionException e) {
            if (e.getCause() instanceof RuntimeException runtime) {
                throw runtime;
            }
            if (e.getCause() instanceof Error error) {
                throw error;
            }
            throw new IllegalStateException("the call could not run", e.getCause());
        } finally {
            thread.shutdownNow();
        }
    }

    /** The clock's time after each step, in the order taken. */
    public List<Long> steps() {
        return List.copyOf(steps);
    }
}
