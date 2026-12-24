import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.jar.JarFile;

// Use the same Java source launcher as EngineView. Only load pinned library
// classes, with initialization disabled. Never put the input APK on this path.
class EngineOrigins {
    public static void main(String[] args) throws Exception {
        var root = Path.of(args[0]);
        var loader = EngineOrigins.class.getClassLoader();
        int checked = 0;
        for (String line : Files.readAllLines(Path.of("origins.tsv"))) {
            var pair = line.split("\t");
            var jar = root.resolve(pair[0]);
            String entry = pair[1];
            String name = entry.substring(0, entry.length() - 6).replace('/', '.');
            var type = Class.forName(name, false, loader);
            var source = Path.of(type.getProtectionDomain().getCodeSource().getLocation().toURI());
            if (!Files.isSameFile(jar, source))
                throw new AssertionError(name + " resolved to " + source + " instead of " + jar);
            try (var file = new JarFile(jar.toFile());
                 var expected = file.getInputStream(file.getJarEntry(entry));
                 var actual = type.getResourceAsStream("/" + entry)) {
                if (!Arrays.equals(expected.readAllBytes(), actual.readAllBytes()))
                    throw new AssertionError("Unexpected class resource for " + name);
            }
            checked++;
        }
        System.out.println("Verified engine class origins: " + checked);
    }
}
