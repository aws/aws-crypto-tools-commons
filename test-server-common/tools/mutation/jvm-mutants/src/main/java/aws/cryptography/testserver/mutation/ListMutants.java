package aws.cryptography.testserver.mutation;

import java.io.BufferedWriter;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.pitest.classinfo.ClassByteArraySource;
import org.pitest.classinfo.ClassName;
import org.pitest.classpath.ClassPathByteArraySource;
import org.pitest.classpath.ClassloaderByteArraySource;
import org.pitest.classpath.CodeSource;
import org.pitest.classpath.DefaultCodeSource;
import org.pitest.mutationtest.EngineArguments;
import org.pitest.mutationtest.MutationConfig;
import org.pitest.mutationtest.build.CompoundInterceptorFactory;
import org.pitest.mutationtest.build.MutationInterceptor;
import org.pitest.mutationtest.build.MutationSource;
import org.pitest.mutationtest.build.TestPrioritiser;
import org.pitest.mutationtest.config.PluginServices;
import org.pitest.mutationtest.config.ReportOptions;
import org.pitest.mutationtest.engine.Mutater;
import org.pitest.mutationtest.engine.MutationDetails;
import org.pitest.mutationtest.engine.MutationEngine;
import org.pitest.mutationtest.engine.gregor.config.GregorEngineFactory;
import org.pitest.mutationtest.incremental.NullHistory;
import org.pitest.util.PitError;
import org.pitest.plugin.FeatureParser;

/**
 * Lists PIT's mutants of a library and writes each mutant's class file, for {@link MutantSwitch}.
 *
 * <p>Usage: {@code ListMutants <classpath.txt> <repo root> <source root>[:<source root>...] <out dir> [<lines>]}
 *
 * <p>{@code <lines>}, when given, keeps only mutants on the listed lines, one
 * {@code <file relative to the repo root><tab><line>} per line.
 *
 * <p>The system properties {@code mutants.roots} and {@code mutants.skipMethods} narrow it to
 * some methods; see {@link MethodScope}.
 *
 * <p>It reads the classes from the class path that MutantSwitch wrote, so the
 * mutants start from the bytes the server loads. The classes mutated are those
 * whose source file is under a source root. PIT's default mutators and its
 * default filters apply, the same as a {@code pitest-maven} run, so a mutant
 * that PIT leaves out (for example in a static initializer or a logging call)
 * is left out here too.
 *
 * <p>It writes {@code <out dir>/mutants.tsv}, one line per mutant: id, file
 * (relative to the repo root), line, mutator, method, method descriptor,
 * instruction indexes, class and description. The middle five name the
 * mutant the way a pitest-maven {@code mutations.xml} does. Ids
 * start at 1. The class file is {@code <out dir>/bytes/<id>/<class name>.class}.
 */
public final class ListMutants {

    private ListMutants() {
    }

    public static void main(String[] args) throws IOException {
        List<String> classPath = Arrays.asList(Files.readString(Path.of(args[0])).trim().split(File.pathSeparator));
        Path repo = Path.of(args[1]).toAbsolutePath().normalize();
        List<Path> sourceRoots = Stream.of(args[2].split(":")).map(root -> Path.of(root).toAbsolutePath().normalize())
            .toList();
        Path out = Path.of(args[3]);
        Set<String> lines = args.length > 4 ? new HashSet<>(Files.readAllLines(Path.of(args[4]))) : null;

        Set<String> targets = new TreeSet<>();
        Set<String> packages = sourcePackages(sourceRoots, repo, lines, targets);
        List<String> codePaths = new ArrayList<>();
        for (String entry : classPath) {
            if (holdsPackage(Path.of(entry), packages)) {
                codePaths.add(entry);
            }
        }

        ReportOptions options = new ReportOptions();
        options.setClassPathElements(classPath);
        options.setCodePaths(codePaths);
        options.setTargetClasses(List.copyOf(targets));
        // No test runs here; the Tests run against the server later.
        options.setTargetTests(List.of(name -> false));
        options.setMutators(List.of("DEFAULTS"));

        CodeSource code = new DefaultCodeSource(options.getMutationClassPaths());
        // JDK classes come from this JVM, as in a pitest-maven run.
        ClassByteArraySource fromClassPath = new ClassPathByteArraySource(options.getClassPath());
        ClassByteArraySource fromJdk = ClassloaderByteArraySource.fromContext();
        ClassByteArraySource classes = name -> fromClassPath.getBytes(name).or(() -> fromJdk.getBytes(name));
        TestPrioritiser noTests = details -> List.of();
        MutationEngine engine = new GregorEngineFactory().createEngine(
            EngineArguments.arguments().withMutators(options.getMutators()));
        MutationInterceptor filters = new CompoundInterceptorFactory(
                new FeatureParser().parseFeatures(options.getFeatures()),
                new ArrayList<>(PluginServices.makeForContextLoader().findInterceptors()))
            .createInterceptor(options, null, classes, noTests, code, new NullHistory());
        filters.initialise(code);
        MutationSource source = new MutationSource(new MutationConfig(engine, null), noTests, classes, filters);
        Mutater mutater = engine.createMutator(classes);

        MethodScope scope = new MethodScope(classes,
            code.getCodeUnderTestNames().stream().map(ClassName::asInternalName).toList(),
            System.getProperty("mutants.roots"), System.getProperty("mutants.skipMethods"));
        if (scope.reachedCount() >= 0) {
            System.out.println("[ListMutants] the roots reach " + scope.reachedCount() + " methods");
        }

        Files.createDirectories(out);
        int id = 0;
        int skipped = 0;
        int outOfScope = 0;
        try (BufferedWriter tsv = Files.newBufferedWriter(out.resolve("mutants.tsv"), StandardCharsets.UTF_8)) {
            for (ClassName name : new TreeSet<>(code.getCodeUnderTestNames())) {
                List<Mutant> mutants = new ArrayList<>();
                try {
                    for (MutationDetails details : source.createMutations(name)) {
                        Path file = sourceFile(sourceRoots, name.getPackage().asInternalName(), details.getFilename());
                        if (file == null) {
                            continue;
                        }
                        String relative = repo.relativize(file).toString();
                        if (lines != null && !lines.contains(relative + "\t" + details.getLineNumber())) {
                            continue;
                        }
                        if (!scope.keep(name.asInternalName(), details.getMethod(),
                                details.getId().getLocation().getMethodDesc())) {
                            outOfScope++;
                            continue;
                        }
                        mutants.add(new Mutant(details, relative, mutater.getMutation(details.getId()).getBytes()));
                    }
                } catch (PitError e) {
                    // A class that uses a type missing from the server's class path (for example
                    // the optional AWS SDK v1 types) cannot be rewritten. The server cannot run
                    // the code that needs that type either.
                    System.out.println("[ListMutants] skipped " + name.asJavaName() + ": " + e.getMessage().lines().findFirst().orElse(""));
                    skipped++;
                    continue;
                }
                for (Mutant mutant : mutants) {
                    MutationDetails details = mutant.details();
                    id++;
                    Path dir = Files.createDirectories(out.resolve("bytes").resolve(String.valueOf(id)));
                    Files.write(dir.resolve(name.asJavaName() + ".class"), mutant.bytes());
                    tsv.write(String.join("\t", String.valueOf(id), mutant.file(),
                        String.valueOf(details.getLineNumber()), details.getMutator(), details.getMethod(),
                        details.getId().getLocation().getMethodDesc(),
                        details.getId().getIndexes().stream().map(String::valueOf).collect(Collectors.joining(",")),
                        name.asJavaName(), details.getDescription().replace('\t', ' ').replace('\n', ' ')));
                    tsv.newLine();
                }
            }
        }
        System.out.println("[ListMutants] " + id + " mutants; " + skipped + " classes skipped; "
            + outOfScope + " mutants left out by the roots or skipped method names");
    }

    private record Mutant(MutationDetails details, String file, byte[] bytes) {
    }

    /** Packages, in dotted form, that hold a {@code .java} file under a source root. */
    /** The packages of the source files, or with a lines file of its files; adds PIT's target classes for them to targets. */
    private static Set<String> sourcePackages(List<Path> roots, Path repo, Set<String> lines, Set<String> targets)
            throws IOException {
        Set<String> listed = lines == null ? null
            : lines.stream().map(line -> line.split("\t")[0]).collect(Collectors.toSet());
        Set<String> packages = new TreeSet<>();
        for (Path root : roots) {
            try (Stream<Path> files = Files.walk(root)) {
                files.filter(path -> path.toString().endsWith(".java"))
                    .filter(path -> listed == null || listed.contains(repo.relativize(path.toAbsolutePath().normalize()).toString()))
                    .forEach(path -> {
                    Path parent = root.relativize(path).getParent();
                    if (parent == null) {
                        // A default-package class is a target by its name. The target "*" would match PIT
                        // itself, which PIT refuses.
                        String name = path.getFileName().toString().replaceFirst("\\.java$", "");
                        packages.add("");
                        targets.add(name);
                        targets.add(name + "$*");
                    } else {
                        String name = parent.toString().replace(File.separatorChar, '.');
                        packages.add(name);
                        targets.add(name + ".*");
                    }
                });
            }
        }
        return packages;
    }

    /** Whether a class path entry holds a class directly in one of the packages. */
    private static boolean holdsPackage(Path entry, Set<String> packages) throws IOException {
        if (Files.isDirectory(entry)) {
            for (String name : packages) {
                Path dir = entry.resolve(name.replace('.', File.separatorChar));
                try (Stream<Path> files = Files.isDirectory(dir) ? Files.list(dir) : Stream.empty()) {
                    if (files.anyMatch(path -> path.toString().endsWith(".class"))) {
                        return true;
                    }
                }
            }
            return false;
        }
        if (!Files.isRegularFile(entry) || !entry.toString().endsWith(".jar")) {
            return false;
        }
        try (JarFile jar = new JarFile(entry.toFile())) {
            Enumeration<JarEntry> entries = jar.entries();
            while (entries.hasMoreElements()) {
                String name = entries.nextElement().getName();
                int slash = name.lastIndexOf('/');
                if (name.endsWith(".class") && packages.contains(slash < 0 ? "" : name.substring(0, slash).replace('/', '.'))) {
                    return true;
                }
            }
        }
        return false;
    }

    private static Path sourceFile(List<Path> roots, String packagePath, String fileName) {
        for (Path root : roots) {
            Path file = root.resolve(packagePath).resolve(fileName);
            if (Files.isRegularFile(file)) {
                return file;
            }
        }
        return null;
    }
}
