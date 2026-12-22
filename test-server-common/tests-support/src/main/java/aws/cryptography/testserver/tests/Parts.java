package aws.cryptography.testserver.tests;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The parts of the system a model stands for, the calls between them, and the faults of the parts upstream.
 * A model returns it from {@link Checker.Model#parts}, and the dashboard draws it as the parts and calls graph.
 *
 * <p>For example, a cache model's parts are the callers, the Caching CMM, the cache, the keyring, AWS KMS
 * upstream and the test clock. The Caching CMM calls the cache with "get, put, delete", and AWS KMS can fail.
 *
 * @param parts each part, in the order the graph lays them out
 * @param calls who calls whom, and with what
 * @param faults what can go wrong in a part, like "fails partway"; {@code modeled} says whether the model has it as an action yet
 */
public record Parts(List<Part> parts, List<Call> calls, List<Fault> faults) {

    /**
     * One part.
     *
     * @param name its name, like "Cache"
     * @param note a few words under the name, like "local or storm tracking", or ""
     * @param states what the part can be in, in words, like "fresh entry"; empty for a part with no state of its own
     * @param actions what the tests can make the part do, like "get" or "clock step"
     */
    public record Part(String name, String note, List<String> states, List<String> actions) {
    }

    /** {@code from} calls {@code to} with {@code what}, like "get · put · delete". */
    public record Call(String from, String to, String what) {
    }

    /** A fault of {@code part}, like "fails partway". */
    public record Fault(String part, String what, boolean modeled) {
    }

    /** Fails when a call or fault names a part that isn't one of {@code parts}. */
    public Parts {
        Set<String> names = new HashSet<>();
        for (Part p : parts) {
            if (!names.add(p.name())) {
                throw new IllegalArgumentException("two parts are named " + p.name());
            }
        }
        for (Call c : calls) {
            if (!names.contains(c.from()) || !names.contains(c.to())) {
                throw new IllegalArgumentException("the call " + c.what() + " names a part that isn't declared: "
                    + c.from() + " -> " + c.to());
            }
        }
        for (Fault f : faults) {
            if (!names.contains(f.part())) {
                throw new IllegalArgumentException("the fault " + f.what() + " names a part that isn't declared: " + f.part());
            }
        }
        parts = List.copyOf(parts);
        calls = List.copyOf(calls);
        faults = List.copyOf(faults);
    }

    /** As JSON, for a saved map. */
    public Map<String, Object> json() {
        Map<String, Object> out = new LinkedHashMap<>();
        List<Object> ps = new ArrayList<>();
        for (Part p : parts) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("name", p.name());
            m.put("note", p.note());
            m.put("states", p.states());
            m.put("actions", p.actions());
            ps.add(m);
        }
        out.put("parts", ps);
        out.put("calls", calls.stream().map(c -> Map.of("from", c.from(), "to", c.to(), "what", c.what())).toList());
        out.put("faults", faults.stream().map(f -> Map.of("part", f.part(), "what", f.what(), "modeled", f.modeled())).toList());
        return out;
    }
}
