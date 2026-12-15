package aws.cryptography.testserver.mutation;

import java.util.ArrayDeque;
import java.util.Collection;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import org.pitest.classinfo.ClassByteArraySource;
import org.pitest.reloc.asm.ClassReader;
import org.pitest.reloc.asm.Handle;
import org.pitest.reloc.asm.Opcodes;
import org.pitest.reloc.asm.tree.AbstractInsnNode;
import org.pitest.reloc.asm.tree.ClassNode;
import org.pitest.reloc.asm.tree.InvokeDynamicInsnNode;
import org.pitest.reloc.asm.tree.MethodInsnNode;
import org.pitest.reloc.asm.tree.MethodNode;
import org.pitest.reloc.asm.tree.TypeInsnNode;

/**
 * Picks the methods {@link ListMutants} mutates.
 *
 * <p>{@code roots}, when set, keeps only methods that the root methods can call, read from the
 * bytecode. A root is a class glob, such as {@code AwsKmsKeyring_Compile.*} (every method of each
 * mutated class it matches), or {@code <class>#<method>} (every method of that name, in any class
 * on the class path). Calls are followed only into the mutated classes.
 *
 * <p>A call to a method that subclasses override reaches every override in the mutated classes.
 * When reached code creates an object, its methods that override a method of a class or interface
 * outside the mutated classes are reached too, because outside code may call them.
 *
 * <p>{@code skipMethods}, when set, is a regex. A method whose name matches it is never mutated,
 * but the methods it calls are still reached.
 */
final class MethodScope {

    private final ClassByteArraySource classes;
    private final Set<String> targets;
    private final Pattern skip;
    private final Set<String> reached;
    private final Map<String, Optional<ClassNode>> nodes = new HashMap<>();
    private final Map<String, Set<String>> supertypes = new HashMap<>();

    /**
     * @param targets the mutated classes, in internal form such as {@code AwsKmsKeyring_Compile/AwsKmsKeyring}
     * @param roots comma-separated roots, or null to keep every method
     * @param skip a regex of method names never to mutate, or null
     */
    MethodScope(ClassByteArraySource classes, Collection<String> targets, String roots, String skip) {
        this.classes = classes;
        this.targets = new HashSet<>(targets);
        this.skip = skip == null || skip.isEmpty() ? null : Pattern.compile(skip);
        this.reached = roots == null || roots.isEmpty() ? null : reach(roots);
    }

    /** Whether to mutate this method. {@code owner} is in internal form. */
    boolean keep(String owner, String name, String descriptor) {
        if (skip != null && skip.matcher(name).matches()) {
            return false;
        }
        return reached == null || reached.contains(key(owner, name, descriptor));
    }

    int reachedCount() {
        return reached == null ? -1 : reached.size();
    }

    private Set<String> reach(String roots) {
        Set<String> seen = new LinkedHashSet<>();
        Deque<String[]> work = new ArrayDeque<>();
        for (String root : roots.split(",")) {
            root = root.trim();
            int hash = root.indexOf('#');
            if (hash >= 0) {
                String owner = root.substring(0, hash).replace('.', '/');
                String name = root.substring(hash + 1);
                for (MethodNode method : methods(owner)) {
                    if (method.name.equals(name)) {
                        work.add(new String[] {owner, method.name, method.desc});
                    }
                }
            } else {
                Pattern glob = Pattern.compile(Pattern.quote(root.replace('.', '/')).replace("*", "\\E.*\\Q"));
                for (String owner : targets) {
                    if (glob.matcher(owner).matches()) {
                        for (MethodNode method : methods(owner)) {
                            work.add(new String[] {owner, method.name, method.desc});
                        }
                    }
                }
            }
        }
        while (!work.isEmpty()) {
            String[] method = work.pop();
            if (!seen.add(key(method[0], method[1], method[2]))) {
                continue;
            }
            MethodNode body = method(method[0], method[1], method[2]);
            if (body == null) {
                continue;
            }
            for (AbstractInsnNode insn : body.instructions) {
                if (insn instanceof MethodInsnNode call) {
                    boolean exact = call.getOpcode() == Opcodes.INVOKESTATIC || call.getOpcode() == Opcodes.INVOKESPECIAL;
                    called(call.owner, call.name, call.desc, exact, work);
                } else if (insn instanceof InvokeDynamicInsnNode dynamic) {
                    // A lambda or method reference names the method it runs as a bootstrap argument.
                    for (Object argument : dynamic.bsmArgs) {
                        if (argument instanceof Handle handle) {
                            called(handle.getOwner(), handle.getName(), handle.getDesc(), false, work);
                        }
                    }
                } else if (insn instanceof TypeInsnNode type && type.getOpcode() == Opcodes.NEW
                    && targets.contains(type.desc)) {
                    created(type.desc, work);
                }
            }
        }
        return seen;
    }

    /** Queues the methods a call can run. */
    private void called(String owner, String name, String descriptor, boolean exact, Deque<String[]> work) {
        // The method may be declared in a superclass.
        for (String type = owner; type != null; type = node(type).map(node -> node.superName).orElse(null)) {
            if (method(type, name, descriptor) != null) {
                if (targets.contains(type)) {
                    work.add(new String[] {type, name, descriptor});
                }
                break;
            }
        }
        if (exact) {
            return;
        }
        for (String target : targets) {
            if (!target.equals(owner) && supertypes(target).contains(owner) && method(target, name, descriptor) != null) {
                work.add(new String[] {target, name, descriptor});
            }
        }
    }

    /** Queues the methods of a new object that code outside the mutated classes may call. */
    private void created(String type, Deque<String[]> work) {
        Set<String> outside = new HashSet<>();
        for (String supertype : supertypes(type)) {
            if (!targets.contains(supertype)) {
                for (MethodNode method : methods(supertype)) {
                    outside.add(method.name + method.desc);
                }
            }
        }
        for (String declaring = type; declaring != null && targets.contains(declaring);
             declaring = node(declaring).map(node -> node.superName).orElse(null)) {
            for (MethodNode method : methods(declaring)) {
                if ((method.access & Opcodes.ACC_STATIC) == 0 && outside.contains(method.name + method.desc)) {
                    work.add(new String[] {declaring, method.name, method.desc});
                }
            }
        }
    }

    /** Every class and interface the type extends or implements, not counting itself. */
    private Set<String> supertypes(String type) {
        Set<String> found = supertypes.get(type);
        if (found != null) {
            return found;
        }
        found = new HashSet<>();
        Optional<ClassNode> node = node(type);
        if (node.isPresent()) {
            List<String> direct = new java.util.ArrayList<>(node.get().interfaces);
            if (node.get().superName != null) {
                direct.add(node.get().superName);
            }
            for (String supertype : direct) {
                found.add(supertype);
                found.addAll(supertypes(supertype));
            }
        }
        supertypes.put(type, found);
        return found;
    }

    private Optional<ClassNode> node(String type) {
        return nodes.computeIfAbsent(type, name -> classes.getBytes(name.replace('/', '.')).map(bytes -> {
            ClassNode node = new ClassNode();
            new ClassReader(bytes).accept(node, ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);
            return node;
        }));
    }

    private List<MethodNode> methods(String type) {
        return node(type).map(node -> node.methods).orElse(List.of());
    }

    private MethodNode method(String type, String name, String descriptor) {
        for (MethodNode method : methods(type)) {
            if (method.name.equals(name) && method.desc.equals(descriptor)) {
                return method;
            }
        }
        return null;
    }

    private static String key(String owner, String name, String descriptor) {
        return owner + "#" + name + descriptor;
    }
}
