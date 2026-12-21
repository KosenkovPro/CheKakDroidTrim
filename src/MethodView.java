import com.android.tools.smali.baksmali.Adaptors.ClassDefinition;
import com.android.tools.smali.baksmali.Adaptors.MethodDefinition;
import com.android.tools.smali.baksmali.BaksmaliOptions;
import com.android.tools.smali.baksmali.formatter.BaksmaliWriter;
import com.android.tools.smali.dexlib2.dexbacked.*;
import com.android.tools.smali.dexlib2.formatter.DexFormatter;
import com.android.tools.smali.dexlib2.iface.instruction.ReferenceInstruction;
import com.android.tools.smali.dexlib2.iface.reference.MethodReference;
import com.google.gson.*;
import jadx.api.*;
import jadx.api.metadata.annotations.NodeEnd;
import java.io.*;
import java.nio.file.*;
import java.util.*;

class MethodView {
    static final DexFormatter fmt = DexFormatter.INSTANCE;
    static final Gson gson = new Gson();
    record Request(String mode, String query, String owner, String descriptor, int dex, int offset) {}
    final Request q;
    final Map<String,Object> result = new LinkedHashMap<>();
    final List<Object> rows = new ArrayList<>();
    boolean found;
    int classes, methods, bodies, matches;
    MethodView(Request request) { q = request; }

    boolean include(String name) {
        if (!name.toLowerCase(Locale.ROOT).contains(q.query.toLowerCase(Locale.ROOT))) return false;
        return ++matches > q.offset && rows.size() < 80;
    }

    void javaView(File file, DexBackedMethod m) {
        var args = new JadxArgs();
        args.setInputFiles(List.of(file));
        args.setSkipResources(true);
        args.setInlineMethods(false);
        args.setInlineAnonymousClasses(false);
        args.setMoveInnerClasses(false);
        args.setThreadsCount(2);
        args.setCodeWriterProvider(jadx.api.impl.AnnotatedCodeWriter::new);
        result.put("quality", "unmapped");
        try (var jadx = new JadxDecompiler(args)) {
            jadx.load();
            for (var c : jadx.getClassesWithInners()) {
                if (!("L" + c.getRawName().replace('.', '/') + ";").equals(m.getDefiningClass())) continue;
                var info = c.getTopParentClass().getCodeInfo();
                String code = info.getCodeStr();
                for (var jm : c.getMethods()) {
                    if (!jm.getMethodNode().getMethodInfo().getShortId().equals(fmt.getShortMethodDescriptor(m))) continue;
                    int pos = jm.getDefPos();
                    if (pos <= 0 || pos >= code.length()) return;
                    int end = info.getCodeMetadata().getAsMap().entrySet().stream()
                        .filter(e -> e.getKey() > pos && e.getValue() instanceof NodeEnd)
                        .mapToInt(Map.Entry::getKey).min().orElse(-1);
                    if (end < 0 || end > code.length()) return;
                    String excerpt = code.substring(code.lastIndexOf('\n', pos) + 1, end);
                    result.put("quality", excerpt.contains("Method not decompiled:") ? "stub" :
                        excerpt.contains("JADX ERROR:") ? "error" : "noMarkers");
                    putText("java", excerpt);
                    return;
                }
            }
        } catch (Exception | StackOverflowError e) {
            result.put("quality", "failed");
            result.put("failure", e.getClass().getSimpleName());
        }
    }

    void putText(String key, String value) {
        int n = Math.min(120000, value.length());
        if (n > 0 && Character.isHighSurrogate(value.charAt(n - 1))) n--;
        result.put(key, value.substring(0, n));
        result.put(key + "Truncated", n < value.length());
    }

    void scan(int dex) throws Exception {
        File file = new File("code" + dex + ".dex");
        DexBackedDexFile data;
        try (var in = new BufferedInputStream(new FileInputStream(file))) {
            data = DexBackedDexFile.fromInputStream(null, in);
        }
        for (var c : data.getClasses()) {
            classes++;
            int count = 0;
            for (var m : c.getMethods()) {
                count++;
                methods++;
                var impl = m.getImplementation();
                if (impl != null) bodies++;
                if (q.mode.equals("dex_classes")) continue;
                String id = fmt.getMethodDescriptor(m);
                boolean selected = dex == q.dex && id.equals(q.descriptor);
                found |= selected;
                if (q.mode.equals("dex_methods")) {
                    if ((q.owner.isEmpty() || (dex == q.dex && q.owner.equals(c.getType()))) && include(id))
                        rows.add(Map.of("dex", dex, "descriptor", id, "body", impl != null, "flags", m.getAccessFlags()));
                } else if (q.mode.equals("dex_references")) {
                    if (impl == null) continue;
                    int pc = 0;
                    for (var ins : impl.getInstructions()) {
                        if (ins instanceof ReferenceInstruction ri && ri.getReference() instanceof MethodReference ref) {
                            String target = fmt.getMethodDescriptor(ref);
                            if ((selected || target.equals(q.descriptor)) && include(id + " " + target))
                                rows.add(Map.of("dex", dex, "caller", id, "target", target, "pc", pc, "opcode", ins.getOpcode().name));
                        }
                        pc += ins.getCodeUnits();
                    }
                } else if (selected) {
                    var cd = new ClassDefinition(new BaksmaliOptions(), c);
                    var text = new StringWriter();
                    var writer = new BaksmaliWriter(text);
                    if (impl == null) MethodDefinition.writeEmptyMethodTo(writer, m, cd);
                    else new MethodDefinition(cd, m, impl).writeTo(writer);
                    writer.flush();
                    putText("smali", text.toString());
                    javaView(file, m);
                    return;
                }
            }
            if (q.mode.equals("dex_classes") && include(c.getType()))
                rows.add(Map.of("dex", dex, "owner", c.getType(), "methods", count));
        }
    }

    public static void main(String[] args) throws Exception {
        var view = new MethodView(gson.fromJson(Files.readString(Path.of("request.json")), Request.class));
        if (view.q.mode.equals("dex_compare")) view.scan(view.q.dex);
        else {
            for (int i = 0; i < Integer.parseInt(args[0]); i++) view.scan(i);
            if (view.q.mode.equals("dex_references") && !view.found) throw new IOException("Unknown method");
            view.result.put("classes", view.classes);
            view.result.put("methods", view.methods);
            view.result.put("bodies", view.bodies);
            view.result.put("matches", view.matches);
            view.result.put("rows", view.rows);
        }
        Files.writeString(Path.of("result.json"), gson.toJson(view.result));
    }
}
