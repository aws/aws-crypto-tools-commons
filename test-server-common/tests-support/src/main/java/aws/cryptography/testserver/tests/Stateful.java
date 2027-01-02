package aws.cryptography.testserver.tests;

import aws.cryptography.testserver.tests.Checker.Model;
import aws.cryptography.testserver.tests.Driver.History;
import java.util.function.Supplier;

/**
 * A stateful test, written as what happens: what gets the calls, the model its results must match, and the calls.
 *
 * <pre>
 * var cache = newCacheEachRun(mpl, multiThreaded());
 * var model = new LocalCmcModel(ENTRY_CAPACITY, true);
 * Stateful.of(driver, cache, model).sending(randomCalls(CLOCK_MOVES)).oneAtATimeThenParallel();
 * </pre>
 *
 * <p>Each run gets a new object from {@code newTarget}: the one-at-a-time run, the parallel run,
 * and each smaller run that {@link Checker} sends while it shrinks a failure.
 * {@link Checker#assertOneAtATimeThenParallel} says what each run's failure means.
 */
public final class Stateful<T, S, O, R> {

    /** The calls one run sends to {@code target}, with {@code driver}'s seed, waves and clock. */
    @FunctionalInterface
    public interface Calls<T, O, R> {
        History<O, R> send(Driver driver, T target);
    }

    private final Driver driver;
    private final Supplier<T> newTarget;
    private final Model<S, O, R> model;
    private final Calls<T, O, R> calls;

    private Stateful(Driver driver, Supplier<T> newTarget, Model<S, O, R> model, Calls<T, O, R> calls) {
        this.driver = driver;
        this.newTarget = newTarget;
        this.model = model;
        this.calls = calls;
    }

    public static <T, S, O, R> Stateful<T, S, O, R> of(Driver driver, Supplier<T> newTarget, Model<S, O, R> model) {
        return new Stateful<>(driver, newTarget, model, null);
    }

    public Stateful<T, S, O, R> sending(Calls<T, O, R> calls) {
        return new Stateful<>(driver, newTarget, model, calls);
    }

    /** Send the calls one at a time, then in parallel, and fail when a run's results match no order of the model. */
    public void oneAtATimeThenParallel() {
        if (calls == null) {
            throw new IllegalStateException("say which calls to send with sending(...) first");
        }
        Checker.assertOneAtATimeThenParallel(driver, newTarget,
            (run, target) -> Checker.check(model, calls.send(run, target)));
    }
}
