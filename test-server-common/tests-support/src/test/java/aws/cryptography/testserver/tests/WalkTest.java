package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;
import org.junit.jupiter.api.Test;

class WalkTest {

    /** A switch: "on" or "off". "flip" changes it; "wobble" may or may not, so the walk can't follow it. */
    private static final Walk.Space<List<String>, String> SWITCH = new Walk.Space<>() {
        @Override
        public List<String> start() {
            return List.of("off");
        }

        @Override
        public String signature(List<String> node) {
            return state(node);
        }

        @Override
        public int depth(List<String> node) {
            return node.size() - 1;
        }

        @Override
        public String state(List<String> node) {
            return node.get(node.size() - 1);
        }

        @Override
        public List<String> tries(List<String> node) {
            return List.of("flip", "wobble");
        }

        @Override
        public String operation(String t) {
            return t;
        }

        @Override
        public List<List<String>> step(List<String> node, String t) {
            String other = state(node).equals("on") ? "off" : "on";
            if (t.equals("flip")) {
                return List.of(append(node, other));
            }
            return List.of(append(node, state(node)), append(node, other));
        }
    };

    private static List<String> append(List<String> node, String s) {
        List<String> out = new java.util.ArrayList<>(node);
        out.add(s);
        return out;
    }

    @Test
    void eachCellKeepsTheStatesAfterItsCall() {
        List<Walk.Cell<List<String>, String>> cells = Walk.breadthFirst(SWITCH, 10);
        assertEquals(List.of("off | flip", "off | wobble", "on | flip", "on | wobble"),
            cells.stream().map(Walk.Cell::id).toList());
        assertEquals(List.of("on"), cells.get(0).after());
        assertEquals(List.of("off", "on"), cells.get(1).after());
        assertEquals(List.of("off"), cells.get(2).after());
        // "on" was reached by the shortest path: one flip.
        assertEquals(List.of("off"), cells.get(2).before().subList(0, 1));
        assertEquals(2, cells.get(2).before().size());
    }

    @Test
    void aCallWithMoreThanOneOutcomeEndsItsPath() {
        Walk.Space<List<String>, String> wobbleOnly = new Walk.Space<>() {
            public List<String> start() {
                return SWITCH.start();
            }

            public String signature(List<String> n) {
                return SWITCH.signature(n);
            }

            public int depth(List<String> n) {
                return SWITCH.depth(n);
            }

            public String state(List<String> n) {
                return SWITCH.state(n);
            }

            public List<String> tries(List<String> n) {
                return List.of("wobble");
            }

            public String operation(String t) {
                return t;
            }

            public List<List<String>> step(List<String> n, String t) {
                return SWITCH.step(n, t);
            }
        };
        assertEquals(List.of("off | wobble"), Walk.breadthFirst(wobbleOnly, 10).stream().map(Walk.Cell::id).toList());
    }

    @Test
    void partsMustNameDeclaredParts() {
        Parts.Part cache = new Parts.Part("Cache", "", List.of(), List.of("get"));
        assertThrows(IllegalArgumentException.class, () -> new Parts(List.of(cache),
            List.of(new Parts.Call("Caller", "Cache", "get")), List.of()));
        assertThrows(IllegalArgumentException.class, () -> new Parts(List.of(cache), List.of(),
            List.of(new Parts.Fault("AWS KMS", "fails", false))));
    }
}
