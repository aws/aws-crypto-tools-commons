package aws.cryptography.testserver.tests;

import aws.cryptography.testserver.tests.Checker.Explained;
import aws.cryptography.testserver.tests.Checker.Rejected;
import aws.cryptography.testserver.tests.Checker.Rule;
import aws.cryptography.testserver.tests.Checker.Step;
import aws.cryptography.testserver.tests.Checker.Verdict;
import aws.cryptography.testserver.tests.Driver.ClockStep;
import aws.cryptography.testserver.tests.Driver.Event;
import aws.cryptography.testserver.tests.Driver.History;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.lang.reflect.RecordComponent;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * Writes each stateful run to a JSON file, for the dashboard's Stateful runs page.
 *
 * <p>The file holds every call with its times, the clock steps, the order the checker found,
 * the model's state after each call in that order and the rule the call matched.
 * A failed run also says which wave no order explains, and which rule each of its other calls breaks.
 * {@code test-server-common/tests-support/STATEFUL-RUNS.md} describes the format.
 *
 * <p>The files go under the directory that the {@value #DIR_PROPERTY} system property names,
 * in a folder per server: {@code <dir>/<server label>/<test class>.<test method>.<mode>.json}.
 * Without the property, or for a driver made without a test ({@link Driver#subject()} is null), nothing is written.
 */
public final class StatefulRunLog {

    public static final String DIR_PROPERTY = "testserver.statefulRuns";
    /** The file format's version, which a reader checks. */
    public static final int SCHEMA = 1;

    private static final ObjectMapper JSON = new ObjectMapper();

    private StatefulRunLog() {
    }

    /**
     * A shrunk run: the file of the run it came from, how many smaller runs shrinking sent,
     * and how many calls the run it came from had.
     */
    public record Shrunk(String from, int tries, int callsBefore) {
    }

    /** Write a run's file, and return its name, or null when nothing was written. {@code shrunk} is null for a run that is not shrunk. */
    public static String write(Driver driver, Verdict verdict, Shrunk shrunk) {
        if (driver.subject() == null) {
            return null;
        }
        String mode = (driver.parallel() ? "parallel" : "one-at-a-time") + (shrunk != null ? "-shrunk" : "");
        return write(driver.subject(), mode, toJson(driver, verdict, shrunk));
    }

    /** Write the file of a fixed test's run of one cell, a call at a time, and return its name, or null when nothing was written. */
    public static String writeFixed(Driver.Subject subject, String cell, Verdict verdict) {
        return write(subject, "fixed", toJson(subject, "fixed", 1, verdict, null, cell));
    }

    private static String write(Driver.Subject subject, String mode, Map<String, Object> json) {
        String dir = System.getProperty(DIR_PROPERTY);
        if (dir == null || dir.isBlank() || json == null) {
            return null;
        }
        String name = shortClass(subject.testClass()) + "." + subject.testMethod() + "." + mode + ".json";
        Path file = Path.of(dir, subject.language(), name);
        try {
            Files.createDirectories(file.getParent());
            JSON.writeValue(file.toFile(), json);
        } catch (IOException e) {
            throw new UncheckedIOException("cannot write " + file, e);
        }
        return name;
    }

    /** The JSON of a driver's run, as maps and lists. */
    static Map<String, Object> toJson(Driver driver, Verdict verdict, Shrunk shrunk) {
        return toJson(driver.subject(), driver.parallel() ? "parallel" : "one-at-a-time", driver.callsPerWave(),
            verdict, shrunk, null);
    }

    /** The JSON of one run, as maps and lists, or null for a verdict made without a check. */
    static Map<String, Object> toJson(Driver.Subject subject, String mode, int callsPerWave, Verdict verdict,
            Shrunk shrunk, String fixedCell) {
        Explained<?, ?, ?> run = verdict.run();
        if (run == null) {
            return null;
        }
        History<?, ?> history = run.history();
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("schema", SCHEMA);
        out.put("testClass", subject == null ? null : subject.testClass());
        out.put("test", subject == null ? null : subject.testMethod());
        out.put("language", subject == null ? null : subject.language());
        out.put("component", run.model().getClass().getSimpleName().replaceFirst("Model$", ""));
        out.put("mode", mode);
        if (fixedCell != null) {
            out.put("fixedCell", fixedCell);
        }
        out.put("seed", Long.toString(history.seed()));
        out.put("callsPerWave", callsPerWave);
        out.put("waves", history.waves().size());
        out.put("passed", verdict.passed());
        out.put("shrunk", shrunk == null ? null : Map.of(
            "from", shrunk.from() == null ? "" : shrunk.from(), "tries", shrunk.tries(), "callsBefore", shrunk.callsBefore()));
        out.put("rules", run.model().rules().stream().map(StatefulRunLog::rule).toList());

        // Times are milliseconds after the first call started, by the test's real clock.
        long zero = Long.MAX_VALUE;
        for (List<? extends Event<?, ?>> wave : history.waves()) {
            for (Event<?, ?> e : wave) {
                zero = Math.min(zero, e.startNanos());
            }
        }
        long base = zero == Long.MAX_VALUE ? 0 : zero;
        List<Object> calls = new ArrayList<>();
        for (List<? extends Event<?, ?>> wave : history.waves()) {
            for (Event<?, ?> e : wave) {
                calls.add(call(e, laneOf(e, run.calls()), base));
            }
        }
        out.put("calls", calls);
        List<Object> steps = new ArrayList<>();
        for (ClockStep step : history.steps()) {
            steps.add(Map.of("wave", step.wave(), "at", ms(step.sentNanos() - base), "clock", step.clockMillis()));
        }
        out.put("clockSteps", steps);
        out.put("initial", value(run.model().initial()));
        List<Object> order = new ArrayList<>();
        for (Step<?, ?, ?> step : run.order()) {
            Map<String, Object> s = new LinkedHashMap<>();
            s.put("call", id(step.event()));
            s.put("rule", step.rule() == null ? null : step.rule().id());
            String cell = cellOf(run.model(), step);
            if (cell != null) {
                s.put("cell", cell);
            }
            s.put("after", value(step.after()));
            order.add(s);
        }
        out.put("order", order);
        if (run.model().cells() != null) {
            out.put("clockCells", clockCells(run));
            out.put("overlaps", overlaps(run));
        }
        if (!verdict.passed()) {
            Map<String, Object> failure = new LinkedHashMap<>();
            failure.put("wave", run.failedWave());
            failure.put("statesBefore", run.statesBefore());
            List<Object> rejected = new ArrayList<>();
            for (Rejected<?, ?> r : run.rejected()) {
                rejected.add(Map.of("call", id(r.event()), "rule", r.rule() == null ? "" : r.rule().id()));
            }
            failure.put("rejected", rejected);
            failure.put("message", verdict.failure().lines().limit(3).reduce((a, b) -> a + "\n" + b).orElse(""));
            out.put("failure", failure);
        }
        return out;
    }

    /** A cell's name: what the model's state said about the call's key just before it, and the kind of call. */
    @SuppressWarnings({"unchecked", "rawtypes"})
    private static String cellOf(Checker.Model model, Step step) {
        Checker.Cells cells = model.cells();
        if (cells == null || step.event() == null) {
            return null;
        }
        String key = cells.key(step.event());
        return cells.state(step.before(), key, cells.millis(step.event())) + " | " + cells.operation(step.event());
    }

    /**
     * The cells of each clock step: for each key that the run's calls use,
     * what the model's state said about it just before the step, and "clock step".
     */
    @SuppressWarnings({"unchecked", "rawtypes"})
    private static List<Object> clockCells(Explained<?, ?, ?> run) {
        Checker.Cells cells = run.model().cells();
        Set<String> keys = new TreeSet<>();
        for (Step<?, ?, ?> step : run.order()) {
            keys.add(cells.key((Event) step.event()));
        }
        Set<Object> out = new LinkedHashSet<>();
        for (ClockStep clockStep : run.history().steps()) {
            Object state = run.model().initial();
            long millis = clockStep.clockMillis();
            for (Step<?, ?, ?> step : run.order()) {
                if (step.event().endNanos() < clockStep.sentNanos()) {
                    state = step.after();
                    millis = cells.millis((Event) step.event());
                }
            }
            for (String key : keys) {
                out.add(cells.state(state, key, millis) + " | clock step");
            }
        }
        return new ArrayList<>(out);
    }

    /**
     * Pairs of calls on one key that overlapped in real time, so neither ended before the other started:
     * what the model's state said about the key before the first of the two in the order, and both kinds of call.
     */
    @SuppressWarnings({"unchecked", "rawtypes"})
    private static List<Object> overlaps(Explained<?, ?, ?> run) {
        Checker.Cells cells = run.model().cells();
        List<? extends Step<?, ?, ?>> order = run.order();
        List<Object> out = new ArrayList<>();
        for (int i = 0; i < order.size(); i++) {
            for (int j = i + 1; j < order.size(); j++) {
                Event a = order.get(i).event(), b = order.get(j).event();
                if (a.wave() != b.wave() || a.precedes(b) || b.precedes(a) || !cells.key(a).equals(cells.key(b))) {
                    continue;
                }
                String opA = cells.operation(a), opB = cells.operation(b);
                String ops = opA.compareTo(opB) <= 0 ? opA + " + " + opB : opB + " + " + opA;
                String state = cells.state(order.get(i).before(), cells.key(a), cells.millis(a));
                out.add(Map.of("cell", state + " | " + ops, "calls", List.of(id(a), id(b))));
            }
        }
        return out;
    }

    private static Map<String, Object> rule(Rule rule) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", rule.id());
        out.put("text", rule.text());
        out.put("allowed", rule.allowed());
        out.put("target", rule.target());
        out.put("quote", rule.quote());
        return out;
    }

    private static Map<String, Object> call(Event<?, ?> e, Lane lane, long base) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", id(e));
        out.put("wave", e.wave());
        out.put("lane", lane.lane());
        if (lane.part() != null) {
            out.put("part", lane.part());
        }
        out.put("op", e.operation() == null ? null : e.operation().getClass().getSimpleName());
        out.put("input", value(e.operation()));
        out.put("result", e.error() != null ? errorText(e.error()) : shortened(String.valueOf(e.result())));
        out.put("error", e.error() != null);
        out.put("start", ms(e.startNanos() - base));
        out.put("end", ms(e.endNanos() - base));
        out.put("startMillis", e.startMillis());
        out.put("endMillis", e.endMillis());
        out.put("clock", e.clockMillis());
        out.put("clockEnd", e.clockEndMillis());
        return out;
    }

    /** A call's id: its wave and its index in the checked history. */
    private static String id(Event<?, ?> e) {
        return e.wave() + "." + e.index();
    }

    /**
     * The driver's call that a checked call came from, and which part of it the checked call is.
     * A test that splits a call into two, like a get and then a put on a miss, keeps the start of the first part
     * and the end of the second, so the parts are found by those times.
     */
    private record Lane(int lane, String part) {
    }

    private static Lane laneOf(Event<?, ?> e, History<?, ?> calls) {
        if (calls == null || e.wave() >= calls.waves().size()) {
            return new Lane(e.index(), null);
        }
        for (Event<?, ?> d : calls.waves().get(e.wave())) {
            boolean sameStart = d.startNanos() == e.startNanos(), sameEnd = d.endNanos() == e.endNanos();
            if (sameStart && sameEnd) {
                return new Lane(d.index(), null);
            }
            if (sameStart) {
                return new Lane(d.index(), "first");
            }
            if (sameEnd) {
                return new Lane(d.index(), "second");
            }
        }
        return new Lane(e.index(), null);
    }

    private static String errorText(Throwable error) {
        String message = error.getMessage() == null ? "" : error.getMessage();
        if (message.length() > 300) {
            message = message.substring(0, 300) + "...";
        }
        return "threw " + error.getClass().getSimpleName() + (message.isEmpty() ? "" : ": " + message);
    }

    private static double ms(long nanos) {
        return Math.round(nanos / 10_000.0) / 100.0;
    }

    /**
     * A value as JSON: a record as an object of its components, a map as an object with sorted keys,
     * a collection as a list, an Optional as its value or null.
     * Components that hold nanosecond times are left out; the call's own times say when it ran.
     */
    static Object value(Object v) {
        if (v instanceof String text) {
            return shortened(text);
        }
        if (v == null || v instanceof Number || v instanceof Boolean) {
            return v;
        }
        if (v instanceof Enum<?> e) {
            return e.name();
        }
        if (v instanceof Optional<?> o) {
            return o.map(StatefulRunLog::value).orElse(null);
        }
        if (v instanceof Throwable t) {
            return errorText(t);
        }
        if (v instanceof Map<?, ?> m) {
            Map<String, Object> out = new TreeMap<>();
            m.forEach((k, x) -> out.put(shortened(String.valueOf(k)), value(x)));
            return out;
        }
        if (v instanceof Collection<?> c) {
            List<Object> out = new ArrayList<>();
            c.forEach(x -> out.add(value(x)));
            if (v instanceof java.util.Set<?>) {
                out.sort((a, b) -> String.valueOf(a).compareTo(String.valueOf(b)));
            }
            return out;
        }
        if (v.getClass().isRecord()) {
            Map<String, Object> out = new LinkedHashMap<>();
            for (RecordComponent c : v.getClass().getRecordComponents()) {
                if (c.getName().endsWith("Nanos")) {
                    continue;
                }
                try {
                    c.getAccessor().setAccessible(true);
                    out.put(c.getName(), value(c.getAccessor().invoke(v)));
                } catch (ReflectiveOperationException e) {
                    out.put(c.getName(), String.valueOf(e));
                }
            }
            return out;
        }
        return v.toString();
    }

    /**
     * A long hex string, like a message's encrypted data keys, as {@code sha256:} and the first 12 hex digits of its
     * hash. The same value gets the same name in every file, and a run's file stays small.
     */
    static String shortened(String text) {
        if (text.length() <= 64 || !text.chars().allMatch(c -> Character.digit(c, 16) >= 0)) {
            return text;
        }
        try {
            byte[] hash = java.security.MessageDigest.getInstance("SHA-256").digest(text.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return "sha256:" + java.util.HexFormat.of().formatHex(hash).substring(0, 12);
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String shortClass(String name) {
        return name.substring(name.lastIndexOf('.') + 1);
    }
}
