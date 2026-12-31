import com.android.tools.smali.baksmali.Adaptors.ClassDefinition;
import com.android.tools.smali.baksmali.Adaptors.MethodDefinition;
import com.android.tools.smali.baksmali.BaksmaliOptions;
import com.android.tools.smali.baksmali.formatter.BaksmaliWriter;
import com.android.tools.smali.dexlib2.dexbacked.*;
import com.android.tools.smali.dexlib2.formatter.DexFormatter;
import com.android.tools.smali.dexlib2.Opcode;
import com.android.tools.smali.dexlib2.iface.MethodImplementation;
import com.android.tools.smali.dexlib2.iface.instruction.*;
import com.android.tools.smali.dexlib2.iface.reference.MethodReference;
import com.google.gson.*;
import jadx.api.*;
import jadx.core.dex.attributes.AFlag;
import jadx.core.dex.attributes.AType;
import jadx.api.metadata.annotations.NodeEnd;
import java.io.*;
import java.nio.file.*;
import java.util.*;

class MethodView {
    static final DexFormatter fmt = DexFormatter.INSTANCE;
    static final Gson gson = new Gson();
    record Request(String mode, String query, String owner, String descriptor, String variant, int dex, int offset) {}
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
        args.setDecompilationMode(DecompilationMode.valueOf(q.variant.toUpperCase(Locale.ROOT)));
        args.setShowInconsistentCode(true);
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
                    var node = jm.getMethodNode();
                    int errors = node.getAll(AType.JADX_ERROR).size();
                    boolean inconsistent = node.contains(AFlag.INCONSISTENT_CODE);
                    result.put("jadxErrors", errors);
                    result.put("inconsistent", inconsistent);
                    int pos = jm.getDefPos();
                    if (pos <= 0 || pos >= code.length()) return;
                    int end;
                    if (m.getImplementation() == null) {
                        // JADX emits no NodeEnd for a declaration without a body.
                        end = code.indexOf(';', pos) + 1;
                        if (end <= pos || code.substring(pos, end).contains("{")) return;
                    } else {
                        end = info.getCodeMetadata().getAsMap().entrySet().stream()
                            .filter(e -> e.getKey() > pos && e.getValue() instanceof NodeEnd)
                            .mapToInt(Map.Entry::getKey).min().orElse(-1);
                    }
                    if (end < 0 || end > code.length()) return;
                    String excerpt = code.substring(code.lastIndexOf('\n', pos) + 1, end);
                    result.put("quality", excerpt.contains("Method not decompiled:") ? "stub" :
                        errors > 0 || excerpt.contains("JADX ERROR:") ? "error" :
                        inconsistent ? "inconsistent" : "noMarkers");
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

    // Work on original DEX code-unit offsets, before any dex2jar transforms.
    // Track one register per pass. A zero constant denotes null at a throw.
    record State(int pc, boolean zero) {}
    static String thrownValue(MethodImplementation impl, Map<Integer,Instruction> code,
                              int target, int register) {
        var queue = new ArrayDeque<State>();
        var seen = new HashSet<State>();
        var blocks = impl.getTryBlocks();
        int budget = 500000;
        boolean reached = false;
        queue.add(new State(0,false));
        while (!queue.isEmpty()) {
            var state = queue.removeFirst();
            if (!seen.add(state)) continue;
            int pc = state.pc();
            if (pc == target) {
                if (!state.zero()) return "unknown";
                reached = true;
                // A catch handler can loop back here with a different value.
            }
            var ins = code.get(pc);
            if (ins == null || ins instanceof PayloadInstruction ||
                ins instanceof com.android.tools.smali.dexlib2.iface.instruction.formats.UnknownInstruction)
                return "unknown";
            var op = ins.getOpcode();
            if (op.canThrow()) {
                // On an exceptional edge the destination has not been written.
                for (var block : blocks) {
                    if (--budget < 0) return "unknown";
                    int delta = pc - block.getStartCodeAddress();
                    if (delta < 0 || delta >= block.getCodeUnitCount()) continue;
                    for (var handler : block.getExceptionHandlers()) {
                        if (--budget < 0) return "unknown";
                        queue.add(new State(handler.getHandlerCodeAddress(),state.zero()));
                    }
                }
            }
            boolean zero = state.zero();
            if (op.setsRegister()) {
                if (!(ins instanceof OneRegisterInstruction write)) return "unknown";
                int dest = write.getRegisterA();
                if (dest == register || (op.setsWideRegister() && dest+1 == register)) {
                    zero = switch (op) {
                        case CONST_4, CONST_16, CONST, CONST_HIGH16 ->
                            ((NarrowLiteralInstruction)ins).getNarrowLiteral() == 0;
                        default -> false;
                    };
                }
            }
            if (op.canContinue()) queue.add(new State(pc+ins.getCodeUnits(),zero));
            if (ins instanceof OffsetInstruction branch && op != Opcode.FILL_ARRAY_DATA) {
                int dest = pc + branch.getCodeOffset();
                if (op == Opcode.SPARSE_SWITCH || op == Opcode.PACKED_SWITCH) {
                    if (!(code.get(dest) instanceof SwitchPayload payload)) return "unknown";
                    for (var entry : payload.getSwitchElements()) {
                        if (--budget < 0) return "unknown";
                        queue.add(new State(pc+entry.getOffset(),zero));
                    }
                } else queue.add(new State(dest,zero));
            }
        }
        return reached ? "null" : "unknown";
    }

    static List<Object> allocationThrows(MethodImplementation impl) {
        var sites = new ArrayList<Object>();
        var code = new LinkedHashMap<Integer,Instruction>();
        int pc = 0;
        for (var ins : impl.getInstructions()) {
            if (code.size() >= 65536) return List.of();
            code.put(pc, ins);
            pc += ins.getCodeUnits();
        }
        for (var entry : code.entrySet()) {
            var ins = entry.getValue();
            if (ins.getOpcode()!=Opcode.NEW_INSTANCE) continue;
            int next = entry.getKey()+ins.getCodeUnits();
            var end = code.get(next);
            if (end==null || end.getOpcode()!=Opcode.THROW) continue;
            int reg = ((OneRegisterInstruction)end).getRegisterA();
            var type = (com.android.tools.smali.dexlib2.iface.reference.TypeReference)
                ((ReferenceInstruction)ins).getReference();
            sites.add(Map.of("allocationPc",entry.getKey(),"type",type.getType(),
                "allocationRegister",((OneRegisterInstruction)ins).getRegisterA(),
                "throwPc",next,"throwRegister",reg,"throwValue",thrownValue(impl,code,next,reg)));
            if (sites.size() == 16) break;
        }
        return sites;
    }

    // Register words are in encoded order, including both halves of wide arguments.
    static List<Integer> operands(Instruction ins) {
        if (ins instanceof RegisterRangeInstruction r) {
            var words = new ArrayList<Integer>();
            for (int i=0; i<r.getRegisterCount(); i++) words.add(r.getStartRegister()+i);
            return words;
        }
        if (ins instanceof FiveRegisterInstruction r)
            return List.of(r.getRegisterC(),r.getRegisterD(),r.getRegisterE(),
                r.getRegisterF(),r.getRegisterG()).subList(0,r.getRegisterCount());
        if (ins instanceof ThreeRegisterInstruction r)
            return List.of(r.getRegisterA(),r.getRegisterB(),r.getRegisterC());
        if (ins instanceof TwoRegisterInstruction r)
            return List.of(r.getRegisterA(),r.getRegisterB());
        if (ins instanceof OneRegisterInstruction r) return List.of(r.getRegisterA());
        return List.of();
    }

    static String expression(String op, List<Integer> words, String ref, Integer result) {
        var regs = words.stream().map(i -> "v"+i).toList();
        String a = regs.isEmpty() ? "" : regs.get(0);
        String b = regs.size()<2 ? "" : regs.get(1);
        if (op.startsWith("if-")) {
            String cmp = switch(op.substring(3,5)) {
                case "eq" -> "==";
                case "ne" -> "!=";
                case "gt" -> ">";
                case "ge" -> ">=";
                case "lt" -> "<";
                case "le" -> "<=";
                default -> throw new IllegalArgumentException(op);
            };
            // Equality with the zero word also tests null for object registers.
            return "if ("+a+" "+cmp+" "+(b.isEmpty() ? "0" : b)+")";
        }
        if (op.startsWith("invoke-") || op.startsWith("filled-new-array"))
            return (result==null ? "" : "v"+result+" = ")+ref+"("+String.join(", ",regs)+")";
        if (op.startsWith("iput")) return b+"."+ref+" = "+a;
        if (op.startsWith("sput")) return ref+" = "+a;
        if (op.startsWith("aput")) return b+"["+regs.get(2)+"] = "+a;
        if (op.equals("new-instance")) return a+" = allocate("+ref+")";
        if (op.equals("new-array")) return a+" = allocateArray("+ref+", "+b+")";
        if (op.endsWith("-switch")) return "switch ("+a+")";
        if (op.startsWith("return")) return a.isEmpty() ? "return" : "return "+a;
        return (op+" "+a).trim();
    }

    // A definition never crosses a branch destination, handler or basic block end.
    // Immutable origins survive source overwrites after a register copy.
    record Origin(int pc, String op, String bits, Integer producerPc) {}
    record Definition(int pc, Origin origin) {}

    static boolean traceInputs(Map<Integer,Instruction> code,
            List<Map<String,Object>> events, Set<Integer> entries) {
        var defs = new HashMap<Integer,Definition>();
        int index=0, remaining=4096;
        Integer producer=null;
        for (var entry:code.entrySet()) {
            int pc=entry.getKey();
            var ins=entry.getValue();
            var opcode=ins.getOpcode();
            String op=opcode.name;
            if (entries.contains(pc)) {
                defs.clear();
                producer=null;
            }
            if (index<events.size() && (int)events.get(index).get("pc")==pc) {
                var row=events.get(index++);
                var inputs=new ArrayList<Object>();
                // new-array reads its size before overwriting its destination.
                var words=operands(ins);
                for (int i=opcode.setsRegister()?1:0; i<words.size(); i++) {
                    int reg=words.get(i);
                    var def=defs.get(reg);
                    if (def==null) continue;
                    if (--remaining<0) return false;
                    inputs.add(Map.of("register",reg,"writePc",def.pc(),"origin",def.origin()));
                }
                if (!inputs.isEmpty()) row.put("inputs",inputs);
            }
            if (opcode.setsRegister() && ins instanceof OneRegisterInstruction write) {
                String bits=null;
                if (op.startsWith("const") && ins instanceof WideLiteralInstruction literal)
                    bits=opcode.setsWideRegister()
                        ? Long.toHexString(literal.getWideLiteral())
                        : Integer.toHexString((int)literal.getWideLiteral());
                var origin=new Origin(pc,op,bits,op.startsWith("move-result")?producer:null);
                // Read both words before updating either for overlapping move-wide.
                Definition low=null, high=null;
                if (op.startsWith("move") && ins instanceof TwoRegisterInstruction move) {
                    low=defs.get(move.getRegisterB());
                    high=defs.get(move.getRegisterB()+1);
                }
                int dst=write.getRegisterA();
                defs.put(dst,new Definition(pc,low==null?origin:low.origin()));
                if (opcode.setsWideRegister())
                    defs.put(dst+1,new Definition(pc,high==null?origin:high.origin()));
            }
            producer=op.startsWith("invoke-") || op.startsWith("filled-new-array") ? pc : null;
            if (!opcode.canContinue() || ins instanceof PayloadInstruction ||
                    (ins instanceof OffsetInstruction && opcode!=Opcode.FILL_ARRAY_DATA)) {
                defs.clear();
                producer=null;
            }
        }
        return true;
    }

    // Code unit addresses are relative to the original DEX, never JVM offsets.
    static Map<String,Object> effects(MethodImplementation impl) {
        var code = new LinkedHashMap<Integer,Instruction>();
        int pc = 0, budget = 1000000;
        for (var ins : impl.getInstructions()) {
            if (code.size() >= 32768) return Map.of("complete",false);
            code.put(pc, ins);
            pc += ins.getCodeUnits();
        }
        var events = new ArrayList<Map<String,Object>>();
        var entries = new HashSet<Integer>();
        var handlers = new ArrayList<Object>();
        for (var block : impl.getTryBlocks()) {
            int start = block.getStartCodeAddress();
            for (var h : block.getExceptionHandlers()) {
                String type = Objects.toString(h.getExceptionType(),"*");
                if ((budget -= 96 + type.length()) < 0) return Map.of("complete",false);
                entries.add(h.getHandlerCodeAddress());
                handlers.add(Map.of("start",start,"end",start+block.getCodeUnitCount(),
                    "type",type,"target",h.getHandlerCodeAddress()));
            }
        }
        for (var entry : code.entrySet()) {
            pc = entry.getKey();
            var ins = entry.getValue();
            String op = ins.getOpcode().name;
            String kind = ins instanceof OffsetInstruction ? "branch" :
                op.startsWith("invoke-") ? "call" :
                op.startsWith("iput") || op.startsWith("sput") || op.startsWith("aput") ? "write" :
                op.startsWith("monitor-") ? "monitor" :
                op.startsWith("new-") || op.startsWith("filled-new-array") ? "allocation" :
                op.equals("throw") || op.startsWith("return") ? "exit" : null;
            if (kind == null) continue;
            var row = new LinkedHashMap<String,Object>();
            row.put("pc",pc);
            row.put("op",op);
            row.put("kind",kind);
            if (ins instanceof OffsetInstruction branch) {
                int target = pc + branch.getCodeOffset();
                if (op.equals("fill-array-data")) row.put("kind","dataWrite");
                if (!op.equals("fill-array-data") && !op.endsWith("-switch")) entries.add(target);
                row.put("target",target);
                if (ins.getOpcode().canContinue()) row.put("next",pc+ins.getCodeUnits());
                if (op.endsWith("-switch")) {
                    if (!(code.get(target) instanceof SwitchPayload payload)) return Map.of("complete",false);
                    var cases = new TreeMap<Integer,Integer>();
                    for (var item : payload.getSwitchElements()) {
                        if ((budget -= 32)<0) return Map.of("complete",false);
                        entries.add(pc+item.getOffset());
                        cases.put(item.getKey(),pc+item.getOffset());
                    }
                    row.put("cases",cases);
                }
            }
            if (ins instanceof ReferenceInstruction ref) {
                String name = fmt.getReference(ref.getReference());
                if ((budget -= name.length())<0) return Map.of("complete",false);
                row.put("reference",name);
            }
            var words = operands(ins);
            Integer resultReg = null;
            int after = pc+ins.getCodeUnits();
            if ((kind.equals("call") || op.startsWith("filled-new-array"))
                    && code.get(after) instanceof OneRegisterInstruction move
                    && move.getOpcode().name.startsWith("move-result")) {
                resultReg = move.getRegisterA();
                row.put("resultPc",after);
                row.put("resultRegister",resultReg);
                row.put("resultOp",move.getOpcode().name);
            }
            String text = expression(op,words,Objects.toString(row.get("reference"),op),resultReg);
            if ((budget -= 240+words.size()*8+text.length())<0) return Map.of("complete",false);
            row.put("registerWords",words);
            row.put("expression",text);
            events.add(row);
        }
        boolean traced=traceInputs(code,events,entries);
        return Map.of("complete",true,"events",events,"handlers",handlers,"inputTraceLimited",!traced);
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
                    if ((q.descriptor.isEmpty() || id.equals(q.descriptor)) && (q.owner.isEmpty() || (dex == q.dex && q.owner.equals(c.getType()))) && include(id))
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
                    int units = 0, instructions = 0;
                    if (impl != null) {
                        int conditionals=0, jumps=0, switches=0, calls=0, throwsCount=0, monitors=0, catchAll=0;
                        for (var instruction : impl.getInstructions()) {
                            units += instruction.getCodeUnits();
                            instructions++;
                            String op = instruction.getOpcode().name();
                            if (op.startsWith("IF_")) conditionals++;
                            if (op.startsWith("GOTO")) jumps++;
                            if (op.equals("PACKED_SWITCH") || op.equals("SPARSE_SWITCH")) switches++;
                            if (op.startsWith("INVOKE_")) calls++;
                            if (op.equals("THROW")) throwsCount++;
                            if (op.equals("MONITOR_ENTER")) monitors++;
                        }
                        for (var block : impl.getTryBlocks())
                            for (var handler : block.getExceptionHandlers())
                                if (handler.getExceptionType() == null) catchAll++;
                        result.put("controlFlow", Map.of("conditionals",conditionals,"jumps",jumps,
                            "switches",switches,"calls",calls,"throws",throwsCount,"monitors",monitors,
                            "catchAll",catchAll,"continuation",id.contains("Lkotlin/coroutines/Continuation;")));
                        result.put("registers", impl.getRegisterCount());
                        result.put("tryBlocks", impl.getTryBlocks().size());
                        result.put("allocationThrows", allocationThrows(impl));
                        result.put("allocationScanLimited", instructions > 65536 ||
                            ((List<?>)result.get("allocationThrows")).size() == 16);
                    }
                    result.put("body", impl != null);
                    result.put("instructions", instructions);
                    result.put("codeUnits", units);
                    var options = new BaksmaliOptions();
                    options.codeOffsets = true;
                    if (impl != null) {
                        result.put("effects",effects(impl));
                        int parameter = impl.getRegisterCount();
                        var types = m.getParameterTypes();
                        for (var type : types) parameter -= Set.of("J","D").contains(type.toString()) ? 2 : 1;
                        boolean instance = (m.getAccessFlags() & 8)==0;
                        if (instance) parameter--;
                        if (parameter < 0) throw new IOException("Invalid DEX parameter frame");
                        result.put("parameterBase",parameter);
                        var bindings = new ArrayList<Object>();
                        if (instance) bindings.add(Map.of("register",parameter++,"type",m.getDefiningClass(),"name","this"));
                        for (int i=0;i<types.size();i++) {
                            var type = types.get(i).toString();
                            bindings.add(Map.of("register",parameter,"type",type,"name","arg"+i));
                            parameter += Set.of("J","D").contains(type) ? 2 : 1;
                        }
                        result.put("parameterBindings",bindings);
                    }
                    var cd = new ClassDefinition(options, c);
                    var text = new StringWriter();
                    var writer = new BaksmaliWriter(text);
                    if (impl == null) MethodDefinition.writeEmptyMethodTo(writer, m, cd);
                    else new MethodDefinition(cd, m, impl).writeTo(writer);
                    writer.flush();
                    String smali = text.toString();
                    if (smali.length() > 120000 && smali.length() <= 512000) {
                        result.put("smali",smali);
                        result.put("smaliTruncated",false);
                    } else putText("smali",smali);
                    javaView(file, m);
                    // Preserve the original diagnostics. FALLBACK uses unstructured
                    // branches, so its output is for review, never verified Java.
                    if ("auto".equals(q.variant) && "stub".equals(result.get("quality"))) {
                        var retry = new MethodView(new Request(q.mode, q.query, q.owner,
                            q.descriptor, "fallback", q.dex, q.offset));
                        retry.javaView(file, m);
                        retry.result.put("variant", "fallback");
                        retry.result.put("verified", false);
                        result.put("jadxRetry", retry.result);
                    }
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
