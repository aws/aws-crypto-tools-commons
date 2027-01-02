package aws.cryptography.testserver.tests;

import aws.cryptography.testserver.tests.Driver.Event;
import aws.cryptography.testserver.tests.Driver.History;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Supplier;

/**
 * Judges a {@link History} of parallel calls against a one-thread {@link Model} of the component.
 *
 * <p>The history passes when some one-at-a-time order of its calls gives each call the outcome it really had,
 * by the model's rules.
 * The order must keep real time: when one call ended before another started, it goes first.
 * The waves of a run never overlap, so the checker orders one wave at a time,
 * carrying every state the model could be in from one wave to the next.
 *
 * <p>Each verdict also holds one order that fits, with the model's state after each call and the rule each call
 * matched.
 * For a failure it holds the longest order that fits, and the rule that each other call of the failing wave breaks.
 * {@link #assertOneAtATimeThenParallel} writes each run to a file ({@link StatefulRunLog}),
 * and shrinks a failed run to the fewest calls that still fail.
 */
public final class Checker {

    /** More model states than this after one wave means the plan is too loose to check. */
    static final int MAX_STATES = 100_000;

    /** How long shrinking one failed run may take, in milliseconds. A test has 5 minutes in all. */
    static final long SHRINK_MILLIS = 60_000;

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

        /**
         * The rule that {@code event} matched when it took the model from {@code before} to {@code after}.
         * When {@code after} is null, the rule that forbids the event's outcome in {@code before}.
         * Null for a model that names no rules.
         */
        default Rule rule(S before, Event<O, R> event, S after) {
            return null;
        }

        /** Every rule that {@link #rule} can name, so a report can show the rules that no run matched. */
        default List<Rule> rules() {
            return List.of();
        }

        /** How this model sorts calls into cells, or null for a model that has no cells. */
        default Cells<S, O, R> cells() {
            return null;
        }

        /** The parts of the system this model stands for, the calls between them and their faults, or null. */
        default Parts parts() {
            return null;
        }
    }

    /**
     * Sorts calls into cells, so a report can show which parts of a component's input space the runs reached.
     * A cell is what the model's state says about one key, like "fresh entry, not in flight", and one kind of call
     * on that key, like "get".
     */
    public interface Cells<S, O, R> {
        /** The key that {@code event} is a call on, like a cache identifier. */
        String key(Event<O, R> event);

        /** The kind of call, in words, like "get" or "put". */
        String operation(Event<O, R> event);

        /** What {@code state} says about {@code key} at {@code millis}, in words. */
        String state(S state, String key, long millis);

        /** The time that {@code event} happened at, by the clock the model reads. */
        long millis(Event<O, R> event);
    }

    /**
     * One rule of a model.
     *
     * @param id a name that stays the same from run to run, like {@code storm-miss-not-in-flight}
     * @param text the rule in words, like "within grace period, key not in flight: miss"
     * @param allowed whether a call that matches it passes; a rule that is not allowed says why a call fails
     * @param target the duvet target of its spec rule, like {@code spec/framework/x.md#section}, or "" when none
     * @param quote that spec rule's exact text, or ""
     */
    public record Rule(String id, String text, boolean allowed, String target, String quote) {
        public static Rule allowed(String id, String text, String target, String quote) {
            return new Rule(id, text, true, target, quote);
        }

        public static Rule broken(String id, String text, String target, String quote) {
            return new Rule(id, text, false, target, quote);
        }
    }

    /**
     * The result of a check: passed, or the first wave no order explains.
     *
     * @param run the history, the order found and the model's states along it; null for a verdict made without a check
     */
    public record Verdict(boolean passed, String failure, Explained<?, ?, ?> run) {
        public Verdict(boolean passed, String failure) {
            this(passed, failure, null);
        }

        static Verdict pass() {
            return new Verdict(true, null);
        }
    }

    /** One call in an order: the model's state before and after it, and the rule it matched. */
    public record Step<S, O, R>(Event<O, R> event, S before, S after, Rule rule) {
    }

    /** A call of the failing wave that does not fit after the longest order, and the rule its outcome breaks. */
    public record Rejected<O, R>(Event<O, R> event, Rule rule) {
    }

    /**
     * A checked run, explained.
     *
     * @param calls the history the driver recorded, before a test split its calls; null when the history is not a driver's
     * @param order an order of every call that fits.
     *     For a failure: an order of the waves before the failing one, then the longest order of the failing wave that fits.
     * @param failedWave the wave no order explains, or -1
     * @param statesBefore for a failure, how many states the model could be in before the failing wave
     * @param rejected for a failure, each call of the failing wave that is not in the order
     */
    public record Explained<S, O, R>(Model<S, O, R> model, History<O, R> history, History<?, ?> calls,
            List<Step<S, O, R>> order, int failedWave, int statesBefore, List<Rejected<O, R>> rejected) {
    }

    /** Check {@code history} against {@code model}. */
    public static <S, O, R> Verdict check(Model<S, O, R> model, History<O, R> history) {
        // A test may split the driver's calls before the check, so the driver's own history names each call's lane.
        History<?, ?> calls = Driver.takeLastRun();
        if (calls != null && (calls.seed() != history.seed() || calls.waves().size() != history.waves().size())) {
            calls = null;
        }
        // ends.get(w): each state the model can be in after wave w, and how the search got there.
        List<Map<S, Back<S>>> ends = new ArrayList<>();
        Map<S, Back<S>> states = new LinkedHashMap<>();
        states.put(model.initial(), null);
        for (int w = 0; w < history.waves().size(); w++) {
            List<Event<O, R>> wave = history.waves().get(w);
            WaveSearch<S, O, R> search = new WaveSearch<>(model, wave);
            Map<S, Back<S>> after = new LinkedHashMap<>();
            for (S state : states.keySet()) {
                search.explore(state, state, 0L, after);
            }
            if (after.isEmpty()) {
                return failed(model, history, calls, ends, w, wave, search, states.size());
            }
            if (after.size() > MAX_STATES) {
                throw new IllegalStateException("wave " + wave.get(0).wave() + " leaves " + after.size()
                    + " model states; make the plan's waves smaller");
            }
            ends.add(after);
            states = after;
        }
        S last = states.keySet().iterator().next();
        List<Step<S, O, R>> order = orderTo(model, history, ends, history.waves().size(), last);
        return new Verdict(true, null, new Explained<>(model, history, calls, order, -1, 0, List.of()));
    }

    /** The verdict of a run whose wave {@code w} no order explains. */
    private static <S, O, R> Verdict failed(Model<S, O, R> model, History<O, R> history, History<?, ?> calls,
            List<Map<S, Back<S>>> ends, int w, List<Event<O, R>> wave, WaveSearch<S, O, R> search, int statesBefore) {
        List<Step<S, O, R>> order = orderTo(model, history, ends, w, search.longestStart);
        S state = search.longestStart;
        Set<Integer> placed = new HashSet<>();
        for (int[] move : search.longestMoves) {
            Event<O, R> event = wave.get(move[0]);
            S next = model.next(state, event).get(move[1]);
            order.add(new Step<>(event, state, next, model.rule(state, event, next)));
            placed.add(move[0]);
            state = next;
        }
        List<Rejected<O, R>> rejected = new ArrayList<>();
        for (int i = 0; i < wave.size(); i++) {
            if (!placed.contains(i)) {
                rejected.add(new Rejected<>(wave.get(i), model.rule(state, wave.get(i), null)));
            }
        }
        String failure = "no one-at-a-time order of wave " + wave.get(0).wave()
            + "'s calls gives every call its outcome, from any of " + statesBefore + " model state(s).\n"
            + "Longest order that fits: " + search.longest + "\n"
            + "States before the wave: " + abbreviate(ends.isEmpty() ? Set.of(model.initial()) : ends.get(w - 1).keySet())
            + "\n" + history;
        return new Verdict(false, failure,
            new Explained<>(model, history, calls, order, wave.get(0).wave(), statesBefore, rejected));
    }

    /** The calls of the waves before {@code wave}, in an order that ends with the model in {@code state}. */
    private static <S, O, R> List<Step<S, O, R>> orderTo(Model<S, O, R> model, History<O, R> history,
            List<Map<S, Back<S>>> ends, int wave, S state) {
        List<int[][]> moves = new ArrayList<>();
        List<S> starts = new ArrayList<>();
        S at = state;
        for (int w = wave - 1; w >= 0; w--) {
            Back<S> back = ends.get(w).get(at);
            moves.add(0, back.moves());
            starts.add(0, back.source());
            at = back.source();
        }
        List<Step<S, O, R>> order = new ArrayList<>();
        for (int w = 0; w < wave; w++) {
            S before = starts.get(w);
            for (int[] move : moves.get(w)) {
                Event<O, R> event = history.waves().get(w).get(move[0]);
                S after = model.next(before, event).get(move[1]);
                order.add(new Step<>(event, before, after, model.rule(before, event, after)));
                before = after;
            }
        }
        return order;
    }

    /**
     * How the search first reached a state at the end of a wave.
     *
     * @param source the state the wave started in
     * @param moves each call's index in the wave, in order, and which of the model's next states it took
     */
    private record Back<S>(S source, int[][] moves) {
    }

    /**
     * Run {@code check} once one call at a time, then in parallel unless the driver is one-at-a-time.
     * Each run gets a new object from {@code setup}.
     * A failure in the one-at-a-time run is a state bug.
     * A failure only in the parallel run is reported as {@code CONCURRENCY BUG}.
     * A failed run is never retried to pass: it is shrunk to the fewest calls that still fail,
     * and the test fails whether or not a smaller run fails.
     * {@link StatefulRunLog} writes each run, and each shrunk run, to a file.
     */
    public static <T> void assertOneAtATimeThenParallel(Driver driver, Supplier<T> setup, Run<T> check) {
        Driver alone = driver.oneAtATime();
        Verdict aloneVerdict = check.run(alone, setup.get());
        String aloneFile = StatefulRunLog.write(alone, aloneVerdict, null);
        if (!aloneVerdict.passed()) {
            throw new AssertionError("STATE BUG: the one-at-a-time run breaks the model (seed="
                + driver.seed() + ")." + shrunk(alone, setup, check, aloneVerdict, aloneFile) + "\n"
                + aloneVerdict.failure());
        }
        if (!driver.parallel()) {
            return;
        }
        Verdict together = check.run(driver, setup.get());
        String togetherFile = StatefulRunLog.write(driver, together, null);
        if (!together.passed()) {
            throw new AssertionError("CONCURRENCY BUG: the one-at-a-time run passes, but the parallel run of "
                + driver.callsPerWave() + " calls a wave breaks the model (seed=" + driver.seed() + ")."
                + shrunk(driver, setup, check, together, togetherFile) + "\n" + together.failure());
        }
    }

    /** Shrink a failed run and write the smallest run that still fails. Says how small it got, or "" when nothing smaller failed. */
    private static <T> String shrunk(Driver driver, Supplier<T> setup, Run<T> check, Verdict failed, String from) {
        Shrink shrink = shrink(driver, setup, check, failed, SHRINK_MILLIS);
        if (shrink == null) {
            return "";
        }
        StatefulRunLog.write(driver.keeping(shrink.keep()), shrink.verdict(),
            new StatefulRunLog.Shrunk(from, shrink.tries(), shrink.callsBefore()));
        return " The smallest run that still fails sends " + shrink.keep().size() + " of its "
            + shrink.callsBefore() + " calls: " + new TreeSet<>(shrink.keep()) + ".";
    }

    /**
     * A shrunk run.
     *
     * @param keep the calls it sends, as {@code "<wave>.<index>"}
     * @param verdict its failed verdict
     * @param tries how many smaller runs shrinking sent
     * @param callsBefore how many calls the failed run sent
     */
    record Shrink(Set<String> keep, Verdict verdict, int tries, int callsBefore) {
    }

    /**
     * The fewest calls of a failed run that still fail, or null when no smaller run fails.
     * Each try sends some of the run's calls to a new object:
     * first without the waves after the one that failed, then without each earlier wave, then without each call.
     * The calls stay the ones the seed made, in the seed's order.
     */
    static <T> Shrink shrink(Driver driver, Supplier<T> setup, Run<T> check, Verdict failed, long millis) {
        if (failed.run() == null || failed.run().calls() == null) {
            return null;
        }
        int failedWave = failed.run().failedWave();
        List<String> all = new ArrayList<>();
        for (List<? extends Event<?, ?>> wave : failed.run().calls().waves()) {
            for (Event<?, ?> event : wave) {
                all.add(event.wave() + "." + event.index());
            }
        }
        long deadline = System.currentTimeMillis() + millis;
        Set<String> keep = new LinkedHashSet<>(all);
        Verdict smallest = null;
        int tries = 0;
        List<Set<String>> trials = new ArrayList<>();
        trials.add(without(all, id -> waveOf(id) > failedWave));
        for (int w = 0; w <= failedWave; w++) {
            trials.add(Set.of("wave " + w));
        }
        for (String id : all) {
            trials.add(Set.of("call " + id));
        }
        for (Set<String> trial : trials) {
            if (System.currentTimeMillis() > deadline) {
                break;
            }
            Set<String> next = new LinkedHashSet<>(keep);
            String only = trial.size() == 1 ? trial.iterator().next() : "";
            if (only.startsWith("wave ")) {
                int wave = Integer.parseInt(only.substring(5));
                next.removeIf(id -> waveOf(id) == wave);
            } else if (only.startsWith("call ")) {
                next.remove(only.substring(5));
            } else {
                next.retainAll(trial);
            }
            if (next.isEmpty() || next.equals(keep)) {
                continue;
            }
            tries++;
            Verdict verdict = tryRun(driver, setup, check, next);
            if (verdict != null && !verdict.passed()) {
                keep = next;
                smallest = verdict;
            }
        }
        return smallest == null ? null : new Shrink(keep, smallest, tries, all.size());
    }

    private static Set<String> without(List<String> ids, java.util.function.Predicate<String> drop) {
        Set<String> kept = new LinkedHashSet<>();
        for (String id : ids) {
            if (!drop.test(id)) {
                kept.add(id);
            }
        }
        return kept;
    }

    /** One run of the calls in {@code keep} on a new object, or null when the run threw. */
    private static <T> Verdict tryRun(Driver driver, Supplier<T> setup, Run<T> check, Set<String> keep) {
        try {
            return check.run(driver.keeping(keep), setup.get());
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static int waveOf(String id) {
        return Integer.parseInt(id.substring(0, id.indexOf('.')));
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
        /** The longest order found, as {@link Back#moves}, and the state it started from. */
        private List<int[]> longestMoves = List.of();
        private S longestStart;
        private final List<Event<O, R>> path = new ArrayList<>();
        private final List<int[]> moves = new ArrayList<>();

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

        /**
         * Add to {@code ends} every state that some order of the calls not in {@code done} ends in,
         * with the first way the search found to reach it from {@code source}, the state the wave started in.
         */
        void explore(S source, S state, long done, Map<S, Back<S>> ends) {
            if (longestStart == null) {
                longestStart = source;
            }
            if (done == all) {
                ends.putIfAbsent(state, new Back<>(source, moves.toArray(new int[0][])));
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
                List<S> nexts = model.next(state, event);
                for (int choice = 0; choice < nexts.size(); choice++) {
                    moves.add(new int[] {i, choice});
                    if (moves.size() > longestMoves.size()) {
                        longest = List.copyOf(path);
                        longestMoves = List.copyOf(moves);
                        longestStart = source;
                    }
                    explore(source, nexts.get(choice), done | bit, ends);
                    moves.remove(moves.size() - 1);
                }
                path.remove(path.size() - 1);
            }
        }
    }

    private record Visit<S>(long done, S state) {
    }
}
