package aws.cryptography.testserver.tests;

import aws.cryptography.testserver.tests.Driver.Event;
import aws.cryptography.testserver.tests.Driver.History;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Supplier;

/**
 * Judges a {@link History} of parallel calls against a one-thread {@link Model} of the component.
 *
 * <p>The history passes when some one-at-a-time order of its calls gives each call the outcome it really had,
 * by the model's rules.
 * The order must keep real time: when one call ended before another started, it goes first.
 * The waves of a run never overlap, so the checker orders one wave at a time,
 * carrying every state the model could be in from one wave to the next.
 */
public final class Checker {

    /** More model states than this after one wave means the plan is too loose to check. */
    static final int MAX_STATES = 100_000;

    private Checker() {
    }

    /**
     * A component's rules, as a one-thread state machine.
     * A state must be immutable and have value equality, such as a record of immutable collections.
     */
    public interface Model<S, O, R> {
        S initial();

        /**
         * The states the component can be in after {@code event} in {@code state},
         * or none when the component may not give {@code event}'s outcome in {@code state}.
         * A rule that allows more than one outcome, such as a cache miss that is always allowed, gives more than one state.
         */
        List<S> next(S state, Event<O, R> event);
    }

    /** The result of a check: passed, or the first wave no order explains. */
    public record Verdict(boolean passed, String failure) {
        static Verdict pass() {
            return new Verdict(true, null);
        }
    }

    /** Check {@code history} against {@code model}. */
    public static <S, O, R> Verdict check(Model<S, O, R> model, History<O, R> history) {
        Set<S> states = new LinkedHashSet<>(List.of(model.initial()));
        for (List<Event<O, R>> wave : history.waves()) {
            WaveSearch<S, O, R> search = new WaveSearch<>(model, wave);
            Set<S> after = new LinkedHashSet<>();
            for (S state : states) {
                search.explore(state, 0L, after);
            }
            if (after.isEmpty()) {
                return new Verdict(false, "no one-at-a-time order of wave " + wave.get(0).wave()
                    + "'s calls gives every call its outcome, from any of " + states.size() + " model state(s).\n"
                    + "Longest order that fits: " + search.longest + "\n"
                    + "States before the wave: " + abbreviate(states) + "\n" + history);
            }
            if (after.size() > MAX_STATES) {
                throw new IllegalStateException("wave " + wave.get(0).wave() + " leaves " + after.size()
                    + " model states; make the plan's waves smaller");
            }
            states = after;
        }
        return Verdict.pass();
    }

    /**
     * Run {@code check} once one call at a time, then in parallel unless the driver is one-at-a-time.
     * Each run gets a new object from {@code setup}.
     * A failure in the one-at-a-time run is a state bug.
     * A failure only in the parallel run is reported as {@code CONCURRENCY BUG}.
     * Neither run is ever retried.
     */
    public static <T> void assertOneAtATimeThenParallel(Driver driver, Supplier<T> setup, Run<T> check) {
        Verdict alone = check.run(driver.oneAtATime(), setup.get());
        if (!alone.passed()) {
            throw new AssertionError("STATE BUG: the one-at-a-time run breaks the model (seed="
                + driver.seed() + ").\n" + alone.failure());
        }
        if (!driver.parallel()) {
            return;
        }
        Verdict together = check.run(driver, setup.get());
        if (!together.passed()) {
            throw new AssertionError("CONCURRENCY BUG: the one-at-a-time run passes, but the parallel run of "
                + driver.callsPerWave() + " calls a wave breaks the model (seed=" + driver.seed() + ").\n"
                + together.failure());
        }
    }

    /** One run of a stateful check on {@code target}, with {@code driver}. */
    @FunctionalInterface
    public interface Run<T> {
        Verdict run(Driver driver, T target);
    }

    private static String abbreviate(Set<?> states) {
        List<Object> shown = new ArrayList<Object>(states).subList(0, Math.min(3, states.size()));
        return shown + (states.size() > shown.size() ? " and " + (states.size() - shown.size()) + " more" : "");
    }

    /** A depth-first search for orders of one wave's calls, remembering what it has tried. */
    private static final class WaveSearch<S, O, R> {
        private final Model<S, O, R> model;
        private final List<Event<O, R>> wave;
        /** {@code before[i]}: the calls that ended before call i started, as a bit set. */
        private final long[] before;
        private final long all;
        private final Set<Visit<S>> visited = new HashSet<>();
        private List<Event<O, R>> longest = List.of();
        private final List<Event<O, R>> path = new ArrayList<>();

        WaveSearch(Model<S, O, R> model, List<Event<O, R>> wave) {
            if (wave.size() > 62) {
                throw new IllegalArgumentException("a wave has at most 62 calls, not " + wave.size());
            }
            this.model = model;
            this.wave = wave;
            this.before = new long[wave.size()];
            for (int i = 0; i < wave.size(); i++) {
                for (int j = 0; j < wave.size(); j++) {
                    if (wave.get(j).precedes(wave.get(i))) {
                        before[i] |= 1L << j;
                    }
                }
            }
            this.all = (1L << wave.size()) - 1;
        }

        /** Add to {@code ends} every state that some order of the calls not in {@code done} ends in. */
        void explore(S state, long done, Set<S> ends) {
            if (done == all) {
                ends.add(state);
                return;
            }
            if (!visited.add(new Visit<>(done, state))) {
                return;
            }
            for (int i = 0; i < wave.size(); i++) {
                long bit = 1L << i;
                if ((done & bit) != 0 || (before[i] & ~done) != 0) {
                    continue;
                }
                Event<O, R> event = wave.get(i);
                path.add(event);
                if (path.size() > longest.size()) {
                    longest = List.copyOf(path);
                }
                for (S next : model.next(state, event)) {
                    explore(next, done | bit, ends);
                }
                path.remove(path.size() - 1);
            }
        }
    }

    private record Visit<S>(long done, S state) {
    }
}
