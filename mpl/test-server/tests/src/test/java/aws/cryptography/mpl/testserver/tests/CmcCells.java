package aws.cryptography.mpl.testserver.tests;

import aws.cryptography.mpl.testserver.client.model.MPLClientError;
import aws.cryptography.mpl.testserver.client.model.CacheType;
import aws.cryptography.mpl.testserver.client.model.NoCache;
import aws.cryptography.mpl.testserver.client.model.StormTrackingCache;
import aws.cryptography.mpl.testserver.client.model.TimeUnits;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheOp;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheReply;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.CacheState;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Delete;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.DefaultCmcModel;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Get;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Inflight;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.LocalCmcModel;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.NoCacheModel;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Put;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.Stored;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.StormTrackingCmcModel;
import aws.cryptography.mpl.testserver.tests.CmcStatefulTest.UpdateUsage;
import aws.cryptography.mpl.testserver.tests.MaterialsCache.Entry;
import aws.cryptography.testserver.tests.Checker;
import aws.cryptography.testserver.tests.Checker.Model;
import aws.cryptography.testserver.tests.Checker.Rule;
import aws.cryptography.testserver.tests.Driver.Event;
import aws.cryptography.testserver.tests.Parts;
import aws.cryptography.testserver.tests.Walk;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;

/**
 * The input space of each cache model, as cells, and the shortest way to reach each cell.
 *
 * <p>A cell is what a model's state says about one key, and one kind of call on that key.
 * The state of a key comes from the model's own {@link CacheState} and the time, through {@link #state}:
 * for example "entry in grace period, in flight, inside grace interval, fan-out has room".
 * The kinds of call are {@link #OPERATIONS}.
 *
 * <p>{@link #map} walks a model from the empty cache, breadth first.
 * From each state it reached, it tries every kind of call on the key {@value #KEY} with a few concrete inputs,
 * and calls on other keys that fill the cache or its fan-out.
 * Each call's result comes from what the spec requires in that state ({@link #expected}),
 * and the model gives the state after it and the rule it matched.
 * Each cell keeps the shortest list of calls that reaches it, which {@link CmcTransitionTest} sends to every server.
 * {@link TransitionMapTest} checks that the saved maps under {@value #MAP_DIR} match what this class makes.
 */
final class CmcCells {

    private CmcCells() {
    }

    static final String KEY = "a";
    static final String MAP_DIR = "transition-maps";
    static final List<String> OPERATIONS = List.of("get", "put", "delete", "update usage", "clock step");

    static final String NO_ENTRY = "no entry";
    static final String FRESH = "fresh entry";
    static final String GRACE = "entry in grace period";
    static final String EXPIRED = "expired entry";
    static final String EVICTED = "evicted entry";

    /** How long a blocked get waits, by the test clock, before the test ends it: past the in-flight TTL. */
    static final int PAST_IN_FLIGHT_TTL_MILLIS = 1_000;

    /**
     * Each cache type that the transition tests check, with the settings its cells need.
     * The storm tracking cache has a fan-out of 2, so two keys in flight fill it.
     */
    enum Kind {
        SINGLE_THREADED("LocalCmc", CmcStatefulTest::singleThreaded, clock -> new LocalCmcModel(CmcStatefulTest.ENTRY_CAPACITY, clock)),
        MULTI_THREADED("SynchronizedLocalCmc", CmcStatefulTest::multiThreaded,
            clock -> new LocalCmcModel(CmcStatefulTest.ENTRY_CAPACITY, clock)),
        STORM_TRACKING("StormTrackingCmc", Kind::stormTracking, clock -> new StormTrackingCmcModel(CmcStatefulTest.ENTRY_CAPACITY,
            clock, CmcStatefulTest.GRACE_PERIOD_MILLIS, CmcStatefulTest.GRACE_INTERVAL_MILLIS, Kind.STORM_FAN_OUT,
            CmcStatefulTest.IN_FLIGHT_TTL_MILLIS)),
        DEFAULT("DefaultCmc", CmcStatefulTest::defaultCache, DefaultCmcModel::new),
        NO("NoCache", () -> CacheType.builder().no(NoCache.builder().build()).build(), clock -> new NoCacheModel());

        static final int STORM_FAN_OUT = 2;

        /** The model's class name without Model, which the run files call the component. */
        final String component;
        final java.util.function.Supplier<CacheType> type;
        final Function<Boolean, Model<CacheState, CacheOp, CacheReply>> model;

        Kind(String component, java.util.function.Supplier<CacheType> type,
                Function<Boolean, Model<CacheState, CacheOp, CacheReply>> model) {
            this.component = component;
            this.type = type;
            this.model = model;
        }

        static CacheType stormTracking() {
            return CacheType.builder()
                .stormTracking(StormTrackingCache.builder()
                    .entryCapacity(CmcStatefulTest.ENTRY_CAPACITY)
                    .gracePeriod(CmcStatefulTest.GRACE_PERIOD_MILLIS)
                    .graceInterval(CmcStatefulTest.GRACE_INTERVAL_MILLIS)
                    .fanOut(STORM_FAN_OUT)
                    .inFlightTTL(CmcStatefulTest.IN_FLIGHT_TTL_MILLIS)
                    .sleepMilli(5)
                    .timeUnits(TimeUnits.MILLISECONDS)
                    .build())
                .build();
        }
    }

    // -----------------------------------------------------------------------
    // The state of one key
    // -----------------------------------------------------------------------

    /** What {@code state} says about {@code key} at {@code millis}, in words, for {@code model}. */
    static String state(Model<CacheState, CacheOp, CacheReply> model, CacheState state, String key, long millis) {
        if (model instanceof NoCacheModel) {
            return NO_ENTRY;
        }
        LocalCmcModel local = (LocalCmcModel) model;
        String entry = entry(local, state, key, millis);
        if (!(model instanceof StormTrackingCmcModel storm)) {
            return entry;
        }
        Inflight inflight = state.inflight().get(key);
        String flight;
        if (inflight == null) {
            flight = "not in flight";
        } else if (millis - inflight.earliestMillis() > storm.inFlightTtlMillis) {
            flight = "in flight, in-flight TTL passed";
        } else if (millis - inflight.earliestMillis() >= storm.graceIntervalMillis) {
            flight = "in flight, grace interval passed";
        } else {
            flight = "in flight, inside grace interval";
        }
        long live = state.inflight().values().stream()
            .filter(i -> millis < i.earliestMillis() + storm.inFlightTtlMillis).count();
        return entry + ", " + flight + ", " + (live >= storm.fanOut ? "fan-out full" : "fan-out has room");
    }

    private static String entry(LocalCmcModel model, CacheState state, String key, long millis) {
        Stored stored = state.entries().get(key);
        if (stored == null) {
            return NO_ENTRY;
        }
        if (millis >= (stored.expiryTime() + 1) * 1000) {
            return EXPIRED;
        }
        if (state.recent().indexOf(key) >= model.entryCapacity) {
            return EVICTED;
        }
        if (model instanceof StormTrackingCmcModel storm && millis >= stored.expiryTime() * 1000 - storm.gracePeriodMillis) {
            return GRACE;
        }
        return FRESH;
    }

    /** The kind of call, in words. */
    static String operation(CacheOp op) {
        return switch (op) {
            case Get get -> "get";
            case CmcStatefulTest.GetOrFetch get -> "get";
            case Put put -> "put";
            case Delete delete -> "delete";
            case UpdateUsage update -> "update usage";
        };
    }

    /** The cells of a cache model, for {@link Checker.Model#cells}. */
    static Checker.Cells<CacheState, CacheOp, CacheReply> cellsOf(Model<CacheState, CacheOp, CacheReply> model,
            boolean followsClock) {
        return new Checker.Cells<>() {
            @Override
            public String key(Event<CacheOp, CacheReply> event) {
                return event.operation().identifier();
            }

            @Override
            public String operation(Event<CacheOp, CacheReply> event) {
                return CmcCells.operation(event.operation());
            }

            @Override
            public String state(CacheState state, String key, long millis) {
                return CmcCells.state(model, state, key, millis);
            }

            @Override
            public long millis(Event<CacheOp, CacheReply> event) {
                return event.earliestMillis(followsClock);
            }
        };
    }

    /**
     * The parts that a cache model stands for, for {@link Checker.Model#parts}.
     * The callers call the cache, and on a miss fetch the materials from upstream and put them.
     * The test clock moves the time the cache reads. The upstream's faults are not actions of the model yet.
     */
    static Parts partsOf(Model<CacheState, CacheOp, CacheReply> model) {
        List<String> states;
        String note;
        if (model instanceof StormTrackingCmcModel) {
            note = model instanceof DefaultCmcModel ? "default: storm tracking" : "storm tracking";
            states = List.of(NO_ENTRY, FRESH, GRACE, EXPIRED, EVICTED, "not in flight", "in flight, inside grace interval",
                "in flight, grace interval passed", "in flight, in-flight TTL passed", "fan-out has room", "fan-out full");
        } else if (model instanceof LocalCmcModel) {
            note = "local";
            states = List.of(NO_ENTRY, FRESH, EXPIRED, EVICTED);
        } else {
            note = "no cache";
            states = List.of(NO_ENTRY);
        }
        List<String> calls = OPERATIONS.subList(0, 4);
        return new Parts(
            List.of(
                new Parts.Part("Callers", "many at once", List.of(), calls),
                new Parts.Part("Cache", note, states, calls),
                new Parts.Part("Materials source", "upstream: keyring and AWS KMS", List.of(), List.of("fetch")),
                new Parts.Part("Test clock", "", List.of(), List.of("clock step"))),
            List.of(
                new Parts.Call("Callers", "Cache", String.join(" · ", calls)),
                new Parts.Call("Callers", "Materials source", "fetch on a miss"),
                new Parts.Call("Test clock", "Cache", "clock step")),
            List.of(
                new Parts.Fault("Materials source", "fetch fails", false),
                new Parts.Fault("Materials source", "fetch slow", false)));
    }

    // -----------------------------------------------------------------------
    // Calls, as the map saves them
    // -----------------------------------------------------------------------

    /**
     * One call of a cell's path.
     *
     * @param op get, put, delete, update usage, or clock step
     * @param key the identifier, for every call but a clock step
     * @param expiry for a put: fresh, grace or expired, which says when the entry expires
     * @param millis for a clock step: how far the clock moves.
     *     For a get that blocks: how far the test moves the clock while it waits.
     * @param expect the ids of the rules the call may match; empty for a clock step
     * @param text the call in words
     */
    record Call(String op, String key, String expiry, long millis, List<String> expect, String text) {
        boolean blocks() {
            return op.equals("get") && millis > 0;
        }

        boolean movesClock() {
            return op.equals("clock step") || blocks();
        }
    }

    /**
     * A cell and the calls that reach and test it.
     *
     * @param path the calls that reach the state
     * @param call the call of the cell's kind
     * @param probe for a clock step: a get after it, which shows the state the step moved to; else null
     * @param rules the ids of the rules that {@code call} may match; more than one where the spec allows more than one outcome
     * @param after what the model's state says about the key after {@code call}, one for each outcome, without repeats
     */
    record Cell(String state, String operation, List<Call> path, Call call, Call probe, List<String> rules, List<String> after) {
        String id() {
            return state + " | " + operation;
        }

        List<Call> calls() {
            List<Call> all = new ArrayList<>(path);
            all.add(call);
            if (probe != null) {
                all.add(probe);
            }
            return all;
        }

        /** Whether reaching or testing the cell moves the clock, which a server whose MPL reads the real clock ignores. */
        boolean needsClock() {
            return calls().stream().anyMatch(Call::movesClock);
        }

        /** Whether some get of the cell must hit, which a server whose clock makes every entry expired never does. */
        boolean expectsHit() {
            return calls().stream().anyMatch(c -> c.op().equals("get")
                && c.expect().stream().anyMatch(r -> r.startsWith("hit") || r.startsWith("storm-hit")));
        }

        /**
         * Whether the cell is a get of a key with no entry it can return, after the fetch that put the key in flight
         * outlived the in-flight TTL, with room for one more fetch. The get must become the next fetcher.
         */
        boolean getsAfterAbandonedFetch() {
            return operation.equals("get")
                && (state.startsWith(NO_ENTRY) || state.startsWith("expired entry") || state.startsWith("evicted entry"))
                && state.contains("in-flight TTL passed, fan-out has room");
        }

        /** The cell in words, for the test's name. */
        @Override
        public String toString() {
            return state + ": " + operation;
        }
    }

    // -----------------------------------------------------------------------
    // What the spec requires
    // -----------------------------------------------------------------------

    /**
     * The results the spec allows for a get of {@code key}: each a reply or an error.
     * A get that blocks is ended by moving the clock past the in-flight TTL, in {@code blockedMillis}.
     */
    record Outcome(CacheReply reply, boolean error, long blockedMillis) {
    }

    static List<Outcome> expected(Model<CacheState, CacheOp, CacheReply> model, CacheState state, String key, long now) {
        Outcome miss = new Outcome(CacheReply.got(Optional.empty()), false, 0);
        if (model instanceof NoCacheModel) {
            return List.of(miss);
        }
        LocalCmcModel local = (LocalCmcModel) model;
        String entry = entry(local, state, key, now);
        boolean cached = entry.equals(FRESH) || entry.equals(GRACE);
        Stored stored = state.entries().get(key);
        Outcome hit = cached ? new Outcome(CacheReply.got(Optional.of(new Entry(stored.put(), stored.creationTime(),
            stored.expiryTime(), stored.messagesUsed(), stored.bytesUsed()))), false, 0) : null;
        if (!(model instanceof StormTrackingCmcModel storm)) {
            return List.of(cached ? hit : miss);
        }
        Inflight inflight = state.inflight().get(key);
        long age = inflight == null ? -1 : now - inflight.earliestMillis();
        long live = state.inflight().values().stream()
            .filter(i -> now < i.earliestMillis() + storm.inFlightTtlMillis).count();
        boolean full = live >= storm.fanOut;
        long blocked = storm.inFlightTtlMillis + PAST_IN_FLIGHT_TTL_MILLIS;
        if (cached) {
            if (full || entry.equals(FRESH)) {
                return List.of(hit);
            }
            return inflight != null && age < storm.graceIntervalMillis ? List.of(hit) : List.of(miss);
        }
        if (inflight != null && age > storm.inFlightTtlMillis) {
            // The spec says only that the operation fails. Native Rust fails, and the Dafny MPL makes this get the
            // next one to fetch, because the grace interval has passed too.
            // A get of another key may have pruned this key from the in-flight keys first; then a full fan-out blocks it.
            return List.of(new Outcome(null, true, 0), full ? new Outcome(miss.reply(), false, blocked) : miss);
        }
        if (inflight != null && age < storm.graceIntervalMillis) {
            // Blocked until the in-flight TTL passes, then fails.
            return List.of(new Outcome(null, true, blocked));
        }
        if (full) {
            // Blocked until a key in flight passes its in-flight TTL and frees a fan-out slot, then told to fetch.
            return List.of(new Outcome(CacheReply.got(Optional.empty()), false, blocked));
        }
        return List.of(miss);
    }

    // -----------------------------------------------------------------------
    // The walk
    // -----------------------------------------------------------------------

    /** A state of the walk: the model's state, the clock, the next unused key, and the calls that reached it. */
    private record Node(CacheState state, long millis, int nextKey, List<Call> path, long seq) {
    }

    /** One call to try: what it sends, and how to name it. */
    private record Try(CacheOp op, String expiry, long stepMillis, String text) {
    }

    /** The time the walk starts at, in epoch milliseconds; the paths are relative to it. */
    static final long START_MILLIS = 1_800_000_000_000L;
    static final int MAX_DEPTH = 40;

    /** Every reachable cell of {@code kind}, in the order the walk found them. */
    static List<Cell> map(Kind kind) {
        Model<CacheState, CacheOp, CacheReply> model = kind.model.apply(true);
        List<Cell> cells = new ArrayList<>();
        for (Walk.Cell<Step, Try> found : Walk.breadthFirst(space(model), MAX_DEPTH)) {
            List<Step> steps = found.outcomes();
            Node node = found.before().node();
            Call call = steps.get(0).call(steps);
            Call probe = null;
            Node after = steps.get(0).node();
            // A get after a clock step shows the state it moved to. A step that leaves the state as it was
            // needs none: the cell of a get in that state checks it.
            if (found.call().op() == null && !found.after().get(0).equals(found.state())) {
                List<Step> probes = step(model, after, new Try(new Get(KEY), null, 0, "get " + KEY));
                if (!probes.isEmpty() && !probes.get(0).call(probes).blocks()) {
                    probe = probes.get(0).call(probes);
                }
            }
            cells.add(new Cell(found.state(), found.operation(), node.path(), call, probe, call.expect(), found.after()));
        }
        return List.copyOf(cells);
    }

    /** The walk of {@code model}: calls on {@value #KEY} are its cells, and calls on other keys only move it. */
    private static Walk.Space<Step, Try> space(Model<CacheState, CacheOp, CacheReply> model) {
        return new Walk.Space<>() {
            @Override
            public Step start() {
                return new Step(new Node(model.initial(), START_MILLIS, 0, List.of(), 0), null, null, null);
            }

            @Override
            public String signature(Step s) {
                return CmcCells.signature(model, s.node());
            }

            @Override
            public int depth(Step s) {
                return s.node().path().size();
            }

            @Override
            public String state(Step s) {
                return CmcCells.state(model, s.node().state(), KEY, s.node().millis());
            }

            @Override
            public List<Try> tries(Step s) {
                return CmcCells.tries(model, s.node(), KEY);
            }

            @Override
            public String operation(Try t) {
                return t.op() == null ? "clock step" : CmcCells.operation(t.op());
            }

            @Override
            public List<Step> step(Step s, Try t) {
                return CmcCells.step(model, s.node(), t);
            }

            @Override
            public List<Try> others(Step s) {
                return CmcCells.others(model, s.node());
            }

            // A call on another key that blocks leads nowhere every server goes.
            @Override
            public List<Step> stepOther(Step s, Try t) {
                List<Step> steps = step(s, t);
                return steps.size() == 1 && steps.get(0).call(steps).blocks() ? List.of() : steps;
            }
        };
    }

    /** What the walk keeps apart: the key's state, its rank among the stored keys, and the other keys that count. */
    private static String signature(Model<CacheState, CacheOp, CacheReply> model, Node node) {
        long liveOthers = 0;
        if (model instanceof StormTrackingCmcModel storm) {
            liveOthers = node.state().inflight().entrySet().stream().filter(e -> !e.getKey().equals(KEY)
                && node.millis() < e.getValue().earliestMillis() + storm.inFlightTtlMillis).count();
        }
        int rank = node.state().recent().indexOf(KEY);
        long othersStored = node.state().entries().keySet().stream().filter(k -> !k.equals(KEY)).count();
        return state(model, node.state(), KEY, node.millis()) + "#" + rank + "#" + liveOthers + "#" + othersStored;
    }

    /** The calls on {@code key} to try: a get, a put of each kind of entry, a delete, a usage update, and clock steps. */
    private static List<Try> tries(Model<CacheState, CacheOp, CacheReply> model, Node node, String key) {
        List<Try> tries = new ArrayList<>();
        tries.add(new Try(new Get(key), null, 0, "get " + key));
        long now = node.millis() / 1000;
        int grace = model instanceof StormTrackingCmcModel storm ? (int) (storm.gracePeriodMillis / 2000) : 0;
        tries.add(put(key, node, "fresh", now + CmcStatefulTest.HOUR));
        if (grace > 0) {
            tries.add(put(key, node, "grace", now + grace));
        }
        tries.add(put(key, node, "expired", now - CmcStatefulTest.HOUR));
        tries.add(new Try(new Delete(key), null, 0, "delete " + key));
        tries.add(new Try(new UpdateUsage(key, 10), null, 0, "update usage of " + key + " by 10 bytes"));
        for (long step : clockSteps(model)) {
            tries.add(new Try(null, null, step, "move the clock " + seconds(step)));
        }
        return tries;
    }

    /** Calls on other keys that change what {@value #KEY}'s state says: a put that can evict it, a get that fills the fan-out. */
    private static List<Try> others(Model<CacheState, CacheOp, CacheReply> model, Node node) {
        String other = "k" + node.nextKey();
        long now = node.millis() / 1000;
        List<Try> tries = new ArrayList<>();
        tries.add(put(other, node, "fresh", now + CmcStatefulTest.HOUR));
        if (model instanceof StormTrackingCmcModel) {
            tries.add(new Try(new Get(other), null, 0, "get " + other));
        }
        return tries;
    }

    private static Try put(String key, Node node, String expiry, long expiryTime) {
        long now = node.millis() / 1000;
        return new Try(new Put(key, "put " + node.seq(), Math.min(now, expiryTime) - 60, expiryTime, 0, 0), expiry, 0,
            "put " + key + ", " + switch (expiry) {
                case "fresh" -> "expires in an hour";
                case "grace" -> "expires inside the grace period";
                default -> "expired an hour ago";
            });
    }

    private static List<Long> clockSteps(Model<CacheState, CacheOp, CacheReply> model) {
        if (model instanceof StormTrackingCmcModel storm) {
            return List.of(storm.graceIntervalMillis, storm.inFlightTtlMillis + PAST_IN_FLIGHT_TTL_MILLIS);
        }
        if (model instanceof NoCacheModel) {
            return List.of(2L * CmcStatefulTest.HOUR * 1000);
        }
        return List.of(2L * CmcStatefulTest.HOUR * 1000);
    }

    private static String seconds(long millis) {
        return millis % 3_600_000 == 0 ? millis / 3_600_000 + " hours" : millis % 1000 == 0 ? millis / 1000 + " s" : millis + " ms";
    }

    /** One outcome of a try: the node after it, and the rule it matched. */
    private record Step(Node node, Try t, Outcome outcome, String rule) {
        /** The call as the map saves it, with every rule that any outcome of the same try matched. */
        Call call(List<Step> all) {
            List<String> rules = all.stream().map(Step::rule).filter(r -> r != null).distinct().toList();
            if (t.op() == null) {
                return new Call("clock step", null, null, t.stepMillis(), List.of(), t.text());
            }
            CacheOp op = t.op();
            long blocked = all.stream().mapToLong(s -> s.outcome() == null ? 0 : s.outcome().blockedMillis()).max().orElse(0);
            String text = t.text() + (blocked > 0 ? ", which blocks until the clock moves " + seconds(blocked) : "");
            return new Call(operation(op), op.identifier(), t.expiry(), blocked, rules, text);
        }
    }

    /** Every outcome of {@code t} in {@code node} that the model accepts, with the node after it. */
    private static List<Step> step(Model<CacheState, CacheOp, CacheReply> model, Node node, Try t) {
        if (t.op() == null) {
            Node after = new Node(node.state(), node.millis() + t.stepMillis(), node.nextKey(),
                append(node.path(), new Call("clock step", null, null, t.stepMillis(), List.of(), t.text())), node.seq() + 1);
            return List.of(new Step(after, t, null, null));
        }
        List<Outcome> outcomes = t.op() instanceof Get
            ? expected(model, node.state(), t.op().identifier(), node.millis())
            : List.of(new Outcome(CacheReply.NONE, false, 0));
        List<Step> steps = new ArrayList<>();
        int nextKey = t.op().identifier().equals(KEY) ? node.nextKey() : node.nextKey() + 1;
        for (Outcome outcome : outcomes) {
            long start = node.seq() * 1000 + 1, end = start + 500;
            long clockEnd = node.millis() + outcome.blockedMillis();
            Event<CacheOp, CacheReply> event = new Event<>(0, 0, t.op(), outcome.error() ? null : outcome.reply(),
                outcome.error() ? MPLClientError.builder().message("InFlightTTLExceeded").kind("Throttling").build() : null,
                start, end, node.millis(), clockEnd, node.millis(), clockEnd);
            for (CacheState after : model.next(node.state(), event)) {
                Rule rule = model.rule(node.state(), event, after);
                steps.add(new Step(new Node(after, clockEnd, nextKey, List.of(), node.seq() + 1), t, outcome,
                    rule == null ? null : rule.id()));
            }
        }
        // The path to each node after the call: the calls before it and this call, with all the outcomes' rules.
        List<Step> withPaths = new ArrayList<>();
        for (Step s : steps) {
            Node n = s.node();
            withPaths.add(new Step(new Node(n.state(), n.millis(), n.nextKey(), append(node.path(), s.call(steps)), n.seq()),
                s.t(), s.outcome(), s.rule()));
        }
        return withPaths;
    }

    private static <T> List<T> append(List<T> list, T item) {
        List<T> out = new ArrayList<>(list);
        out.add(item);
        return List.copyOf(out);
    }

    // -----------------------------------------------------------------------
    // The saved maps
    // -----------------------------------------------------------------------

    /** The map of {@code kind} as JSON: the states and kinds of call, then each cell. */
    static Map<String, Object> mapJson(Kind kind) {
        List<Cell> cells = map(kind);
        Model<CacheState, CacheOp, CacheReply> model = kind.model.apply(true);
        Map<String, Rule> rules = new HashMap<>();
        model.rules().forEach(r -> rules.put(r.id(), r));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("schema", 1);
        out.put("component", kind.component);
        out.put("operations", OPERATIONS);
        out.put("parts", model.parts().json());
        out.put("states", List.copyOf(new LinkedHashSet<>(cells.stream().map(Cell::state).toList())));
        List<Object> list = new ArrayList<>();
        for (Cell cell : cells) {
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("id", cell.id());
            c.put("state", cell.state());
            c.put("operation", cell.operation());
            c.put("after", cell.after());
            c.put("rules", cell.rules().stream().map(id -> Map.of("id", id,
                "text", rules.containsKey(id) ? rules.get(id).text() : id)).toList());
            c.put("needsClock", cell.needsClock());
            c.put("expectsHit", cell.expectsHit());
            c.put("path", cell.path().stream().map(CmcCells::callJson).toList());
            c.put("call", callJson(cell.call()));
            c.put("probe", cell.probe() == null ? null : callJson(cell.probe()));
            list.add(c);
        }
        out.put("cells", list);
        return out;
    }

    private static Map<String, Object> callJson(Call call) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("op", call.op());
        if (call.key() != null) {
            out.put("key", call.key());
        }
        if (call.expiry() != null) {
            out.put("expiry", call.expiry());
        }
        if (call.millis() > 0) {
            out.put("millis", call.millis());
        }
        out.put("expect", call.expect());
        out.put("text", call.text());
        return out;
    }

    /** The cells of a saved map, read back for the tests. */
    @SuppressWarnings("unchecked")
    static List<Cell> read(Map<String, Object> json) {
        List<Cell> out = new ArrayList<>();
        for (Object o : (List<Object>) json.get("cells")) {
            Map<String, Object> c = (Map<String, Object>) o;
            List<Call> path = ((List<Object>) c.get("path")).stream().map(x -> call((Map<String, Object>) x)).toList();
            Map<String, Object> probe = (Map<String, Object>) c.get("probe");
            List<String> rules = ((List<Object>) c.get("rules")).stream()
                .map(r -> (String) ((Map<String, Object>) r).get("id")).toList();
            out.add(new Cell((String) c.get("state"), (String) c.get("operation"), path,
                call((Map<String, Object>) c.get("call")), probe == null ? null : call(probe), rules,
                List.copyOf((List<String>) c.get("after"))));
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private static Call call(Map<String, Object> c) {
        Number millis = (Number) c.getOrDefault("millis", 0);
        return new Call((String) c.get("op"), (String) c.get("key"), (String) c.get("expiry"), millis.longValue(),
            List.copyOf((List<String>) c.get("expect")), (String) c.get("text"));
    }
}
