import com.google.gson.Gson;
import com.googlecode.d2j.dex.Dex2Asm;
import com.googlecode.d2j.node.DexFileNode;
import com.googlecode.d2j.reader.DexFileReader;
import com.sun.source.tree.ClassTree;
import com.sun.source.tree.CompilationUnitTree;
import com.sun.source.tree.MethodTree;
import com.sun.source.tree.TryTree;
import com.sun.source.util.Trees;
import com.sun.source.util.TreeScanner;
import com.sun.source.util.JavacTask;
import java.io.*;
import java.net.URI;
import java.nio.file.*;
import java.util.*;
import javax.tools.*;
import org.benf.cfr.reader.api.*;
import org.benf.cfr.reader.bytecode.analysis.parse.utils.Pair;
import org.jetbrains.java.decompiler.main.decompiler.BaseDecompiler;
import org.jetbrains.java.decompiler.main.extern.*;
import org.objectweb.asm.*;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.commons.ClassRemapper;
import org.objectweb.asm.commons.Remapper;
import javax.lang.model.SourceVersion;

class EngineView {
    record Request(int dex, String descriptor) {}
    record Target(String name, byte[] bytes) {}

    // dex2jar can drop a protected array access as unreachable. Retry from
    // pristine DEX with only the transformations needed to emit JVM locals.
    static class PreserveHandlers extends Dex2Asm {
        @Override public void optimize(com.googlecode.dex2jar.ir.IrMethod ir) {
            T_zero.transform(ir);
            T_new.transform(ir);
            T_type.transform(ir);
            T_unssa.transform(ir);
            T_ir2jRegAssign.transform(ir);
        }
    }

    static Target convert(Request q, Map<String,Object> result, boolean retry) throws Exception {
        int split = q.descriptor.indexOf(";->");
        if (split < 2) throw new IOException("Descriptor");
        String owner = q.descriptor.substring(0, split + 1);
        var reader = new DexFileReader(Path.of("code" + q.dex + ".dex"));
        var names = reader.getClassNames();
        int i = names.indexOf(owner);
        if (i < 0 || i != names.lastIndexOf(owner)) throw new IOException("Ambiguous class");
        var node = new DexFileNode();
        node.dexVersion = reader.getDexVersion();
        reader.accept(node, i, 0);
        var cls = node.clzs.get(0);
        cls.methods.removeIf(m -> !q.descriptor.equals(m.method.getOwner()+"->"+m.method.getName()+m.method.getDesc()));
        if (cls.methods.size()!=1) throw new IOException("Method");
        var writer = new ClassWriter(ClassWriter.COMPUTE_MAXS);
        var original = cls.methods.get(0).codeNode;
        var expected = new ArrayList<String>();
        if (original != null && original.tryStmts != null)
            for (var region : original.tryStmts)
                for (String type : region.type)
                    expected.add(type == null ? "*" : Type.getType(type).getInternalName());
        var converter = retry ? new PreserveHandlers() : new Dex2Asm();
        converter.convertDex(node, name -> writer);
        byte[] bytes = writer.toByteArray();
        var check = new ClassNode();
        new ClassReader(bytes).accept(check, 0);
        if (check.methods.size()!=1) throw new IOException("Method count");
        var method = check.methods.get(0);
        if (!q.descriptor.equals("L"+check.name+";->"+method.name+method.desc))
            throw new IOException("Changed descriptor");
        if (cls.methods.get(0).codeNode != null && method.instructions.size()==0)
            throw new IOException("Missing body");
        var actual = new ArrayList<String>();
        for (var block : method.tryCatchBlocks)
            actual.add(block.type == null ? "*" : block.type);
        result.put("sameHandlerSequence",expected.equals(actual));
        result.put("dexHandlers",expected.size());
        result.put("jvmHandlers",actual.size());
        result.put("preserveHandlers",retry);
        var available = new HashMap<String,Integer>();
        for (String type : actual) available.merge(type,1,Integer::sum);
        for (String type : expected) {
            if (available.merge(type,-1,Integer::sum) < 0) {
                if (retry) throw new IOException("Missing exception handler");
                result.put("initialHandlers",actual.size());
                return convert(q,result,true);
            }
        }
        if (check.name.startsWith("/") || check.name.contains("//") ||
            !check.name.matches("[\\p{L}\\p{M}\\p{N}_$/-]+")) throw new IOException("Class name");
        return new Target(check.name,bytes);
    }

    // Encode only presentation identifiers. Identity was checked on the original bytecode.
    static Target displayCopy(Target target, Map<String,String> aliases) {
        var renamer = new Remapper() {
            String safe(String id) {
                if (id.isEmpty() || (SourceVersion.isIdentifier(id) && !SourceVersion.isKeyword(id)
                        && !id.startsWith("DroidTrimHex_") && !id.matches(".*\\$[0-9].*"))) return id;
                String alias = "DroidTrimHex_"+HexFormat.of().formatHex(id.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                if (aliases.size() >= 2048 || alias.length()>4096) throw new IllegalArgumentException("Name limit");
                aliases.put(alias,id);
                return alias;
            }
            public String map(String name) {
                String[] parts=name.split("/",-1);
                for (int i=0;i<parts.length;i++) parts[i]=safe(parts[i]);
                return String.join("/",parts);
            }
            public String mapFieldName(String owner,String name,String desc) {return safe(name);}
            public String mapMethodName(String owner,String name,String desc) {
                return name.equals("<init>") || name.equals("<clinit>") ? name : safe(name);
            }
        };
        var writer = new ClassWriter(0);
        new ClassReader(target.bytes).accept(new ClassRemapper(writer,renamer),0);
        return new Target(renamer.map(target.name),writer.toByteArray());
    }

    static String cfr(Target target) {
        var text = new StringBuilder();
        var input = new ClassFileSource() {
            public void informAnalysisRelativePathDetail(String a,String b) {}
            public Collection<String> addJar(String s) { return List.of(); }
            public String getPossiblyRenamedPath(String path) { return path; }
            public Pair<byte[],String> getClassFileContent(String path) throws IOException {
                if (!path.equals(target.name+".class")) throw new FileNotFoundException();
                return new Pair<>(target.bytes,path);
            }
        };
        var sink = new OutputSinkFactory() {
            public List<SinkClass> getSupportedSinks(SinkType type,Collection<SinkClass> available) {
                return type==SinkType.JAVA ? List.of(SinkClass.STRING) : List.of();
            }
            public <T> Sink<T> getSink(SinkType type,SinkClass kind) {
                return value -> {if (type==SinkType.JAVA) text.append(value);};
            }
        };
        new CfrDriver.Builder().withClassFileSource(input).withOutputSink(sink)
            .withOptions(Map.of("silent","true","hidebridgemethods","false","removeboilerplate","false"))
            .build().analyse(List.of(target.name+".class"));
        return text.toString();
    }

    static String vineflower(Target target) {
        var text = new StringBuilder();
        var source = new IContextSource() {
            public String getName() { return "Selected"; }
            public Entries getEntries() { return new Entries(List.of(Entry.atBase(target.name)), List.of(), List.of()); }
            public InputStream getInputStream(String name) throws IOException {
                if (!name.equals(target.name+".class")) throw new FileNotFoundException();
                return new ByteArrayInputStream(target.bytes);
            }
            public IOutputSink createOutputSink(IResultSaver saver) {
                return new IOutputSink() {
                    public void begin() {}
                    public void acceptClass(String name,String file,String code,int[] mapping) {
                        if (target.name.equals(name) && code != null) text.append(code);
                    }
                    public void acceptDirectory(String dir) {}
                    public void acceptOther(String file) {}
                    public void close() {}
                };
            }
        };
        var engine = new BaseDecompiler(new org.jetbrains.java.decompiler.main.decompiler.ConsoleFileSaver(null),Map.of("thread-count","1","include-classpath","0",
            "remove-bridge","0","remove-synthetic","0","hide-default-constructor","0"),IFernflowerLogger.NO_OP);
        engine.addSource(source);
        engine.decompileContext();
        return text.toString();
    }

    // Move the entire catch clause, never its body alone. Require a single
    // unambiguous protected range and the exact two handler types from ASM.
    static String restoreCatchOrder(String code, Target target, JavacTask task, CompilationUnitTree unit) {
        var tries = new ArrayList<TryTree>();
        new TreeScanner<Void,Void>() {
            @Override public Void visitTry(TryTree t, Void unused) {
                tries.add(t);
                return super.visitTry(t,unused);
            }
        }.scan(unit,null);
        if (tries.size()!=1) return code;
        var clauses = tries.get(0).getCatches();
        if (clauses.size()!=2) return code;
        String first = clauses.get(0).getParameter().getType().toString();
        if (!first.equals("Throwable") && !first.equals("java.lang.Throwable")) return code;
        var cls = new ClassNode();
        new ClassReader(target.bytes).accept(cls,0);
        var handlers = cls.methods.get(0).tryCatchBlocks;
        if (handlers.size()!=2) return code;
        var a = handlers.get(0);
        var b = handlers.get(1);
        if (a.start!=b.start || a.end!=b.end || a.handler==b.handler ||
            a.type==null || a.type.equals("java/lang/Throwable") ||
            (b.type!=null && !b.type.equals("java/lang/Throwable"))) return code;
        String second = clauses.get(1).getParameter().getType().toString();
        if (!second.equals(a.type.replace('/','.')) &&
            !second.equals(a.type.substring(a.type.lastIndexOf('/')+1))) return code;
        var pos = Trees.instance(task).getSourcePositions();
        int i = (int)pos.getStartPosition(unit,clauses.get(0));
        int j = (int)pos.getEndPosition(unit,clauses.get(0));
        int k = (int)pos.getStartPosition(unit,clauses.get(1));
        int l = (int)pos.getEndPosition(unit,clauses.get(1));
        if (i<0 || i>=j || j>k || k>=l || l>code.length()) return code;
        return code.substring(0,i)+code.substring(k,l)+code.substring(j,k)+code.substring(i,j)+code.substring(l);
    }

    static Map<String,Object> evaluate(String engine,Target target) {
        try {
            String code = engine.equals("cfr") ? cfr(target) : vineflower(target);
            return analyze(code,target,engine.equals("cfr"));
        } catch (Exception | LinkageError | StackOverflowError e) {
            return new LinkedHashMap<>(Map.of("status","failed","failure",e.getClass().getSimpleName()));
        }
    }

    static Map<String,Object> analyze(String code,Target target,boolean repair) throws IOException {
        var out = new LinkedHashMap<String,Object>();
        int length = Math.min(120000,code.length());
        if (length>0 && Character.isHighSurrogate(code.charAt(length-1))) length--;
        out.put("source",code.substring(0,length));
        out.put("truncated",length<code.length());
        if (code.isBlank() || length < code.length()) {
            out.put("status",code.isBlank()?"empty":"truncated");
            return out;
        }
        var diagnostics = new DiagnosticCollector<JavaFileObject>();
        var file = new SimpleJavaFileObject(URI.create("string:///Selected.java"),JavaFileObject.Kind.SOURCE) {
            public CharSequence getCharContent(boolean ignore) {return code;}
        };
        var javac = ToolProvider.getSystemJavaCompiler();
        try (var files = javac.getStandardFileManager(diagnostics,Locale.ROOT,null)) {
            var task = (JavacTask)javac.getTask(null,files,diagnostics,List.of("-proc:none"),null,List.of(file));
            long declarations = 0;
            CompilationUnitTree parsed = null;
            for (var unit : task.parse()) {
                parsed = unit;
                for (var decl : unit.getTypeDecls())
                    if (decl instanceof ClassTree cls)
                        declarations += cls.getMembers().stream().filter(m -> m instanceof MethodTree || m instanceof com.sun.source.tree.BlockTree).count();
            }
            long errors = diagnostics.getDiagnostics().stream().filter(d -> d.getKind()==Diagnostic.Kind.ERROR).count();
            out.put("syntaxErrors",errors);
            out.put("diagnostics",diagnostics.getDiagnostics().stream()
                .filter(d -> d.getKind()==Diagnostic.Kind.ERROR).limit(12)
                .map(d -> Map.of("line",d.getLineNumber(),"column",d.getColumnNumber(),"code",d.getCode())).toList());
            out.put("declarations",declarations);
            String lower = code.toLowerCase(Locale.ROOT);
            boolean stub = lower.contains("couldn't be decompiled") || lower.contains("could not decompile")
                || lower.contains("decompilation failed") || lower.contains("couldn't be rendered")
                || lower.contains("could not be decompiled") || lower.contains("this method has failed to decompile");
            if (repair && parsed!=null && !stub && errors==0 && declarations==1) {
                var recovered = restoreCatchOrder(code,target,task,parsed);
                if (!recovered.equals(code)) {
                    var verified = analyze(recovered,target,false);
                    verified.put("originalSource",code);
                    verified.put("catchOrderRestored",true);
                    return verified;
                }
            }
            if (parsed!=null && errors==0 && !stub && declarations==1)
                out.put("landmarks",landmarks(parsed));
            out.put("stubMarker",stub);
            out.put("status",errors>0?"syntaxError":declarations!=1?"unmapped":stub?"stub":"parsed");
        }
        return out;
    }

    // Structural landmarks for review. Compiler lowering, inlining and
    // finally blocks can change counts even when the behavior is identical.
    static Map<String,Integer> landmarks(CompilationUnitTree unit) {
        var counts = new TreeMap<String,Integer>();
        new TreeScanner<Void,Void>() {
            @Override public Void scan(com.sun.source.tree.Tree tree, Void unused) {
                if (tree == null) return null;
                String label = switch (tree.getKind()) {
                    case IF, CONDITIONAL_EXPRESSION, SWITCH, SWITCH_EXPRESSION,
                         WHILE_LOOP, DO_WHILE_LOOP, FOR_LOOP, ENHANCED_FOR_LOOP -> "branches";
                    case THROW -> "throws";
                    case CATCH -> "catches";
                    case SYNCHRONIZED -> "locks";
                    case METHOD_INVOCATION -> "calls";
                    case ASSIGNMENT -> switch (((com.sun.source.tree.AssignmentTree)tree).getVariable().getKind()) {
                        case ARRAY_ACCESS, MEMBER_SELECT -> "explicitStores";
                        default -> null;
                    };
                    default -> null;
                };
                if (label != null) counts.merge(label,1,Integer::sum);
                return super.scan(tree,unused);
            }
        }.scan(unit,null);
        return counts;
    }

    // Only operate on the verified display copy. The result is never executed.
    static Map<String,Object> retryView(Target display) {
        try {
            var cls = new ClassNode();
            new ClassReader(display.bytes).accept(cls,0);
            var method = cls.methods.get(0);
            int catches = 0;
            for (var block : method.tryCatchBlocks) {
                if (block.type == null) {
                    block.type = "java/lang/Throwable";
                    catches++;
                }
            }
            var sites = new ArrayList<Map<String,Object>>();
            var insns = method.instructions;
            for (var insn : insns.toArray()) {
                if (insn.getOpcode() != Opcodes.NEW) continue;
                var store = insn.getNext();
                if (store == null || store.getOpcode() != Opcodes.ASTORE) continue;
                var value = store.getNext();
                if (value == null || value.getOpcode() != Opcodes.ACONST_NULL) continue;
                var end = value.getNext();
                if (end == null || end.getOpcode() != Opcodes.ATHROW) continue;
                // Java has no syntax for NEW without invokespecial. Preserve the
                // allocation explicitly instead of inventing a constructor call.
                if (sites.size() >= 64) return Map.of("status","limit");
                var type = ((org.objectweb.asm.tree.TypeInsnNode)insn).desc;
                sites.add(Map.of("type",type,"local",((org.objectweb.asm.tree.VarInsnNode)store).var));
                insns.insertBefore(insn,new org.objectweb.asm.tree.LdcInsnNode(Type.getObjectType(type)));
                insns.set(insn,new org.objectweb.asm.tree.MethodInsnNode(Opcodes.INVOKESTATIC,
                    "DroidTrimPseudo","allocateWithoutConstructor","(Ljava/lang/Class;)L"+type+";",false));
            }
            if (catches == 0 && sites.isEmpty()) return Map.of();
            var writer = new ClassWriter(ClassWriter.COMPUTE_MAXS);
            cls.accept(writer);
            var result = evaluate("vineflower",new Target(display.name,writer.toByteArray()));
            result.put("explicitCatchAll",catches);
            result.put("uninitializedAllocations",sites);
            if ("parsed".equals(result.get("status")) && !sites.isEmpty())
                result.put("status","pseudocode");
            return result;
        } catch (Exception | LinkageError | StackOverflowError e) {
            return Map.of("status","failed","failure",e.getClass().getSimpleName());
        }
    }

    public static void main(String[] args) throws Exception {
        var gson = new Gson();
        var q = gson.fromJson(Files.readString(Path.of("request.json")),Request.class);
        var result = new LinkedHashMap<String,Object>();
        try {
            var target = convert(q,result,false);
            result.put("descriptor",q.descriptor);
            result.put("classBytes",target.bytes.length);
            var aliases = new LinkedHashMap<String,String>();
            var display = displayCopy(target,aliases);
            result.put("aliases",aliases);
            result.put("cfr",evaluate("cfr",display));
            var vf = evaluate("vineflower",display);
            result.put("vineflower",vf);
            if (Set.of("stub","syntaxError").contains(vf.get("status"))) {
                var retry = retryView(display);
                if (!retry.isEmpty()) result.put("vineflowerRetry",retry);
            }
        } catch (Exception | LinkageError | StackOverflowError e) {
            result.put("conversionFailure",e.getClass().getSimpleName());
        }
        Files.writeString(Path.of("engines.json"),gson.toJson(result));
    }
}
