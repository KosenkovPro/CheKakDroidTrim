import com.android.apksig.ApkVerifier;
import com.google.gson.Gson;
import jadx.api.JadxDecompiler;
import jadx.core.dex.nodes.RootNode;
import jadx.core.xmlgen.ResTableBinaryParser;
import jadx.core.xmlgen.entry.ValuesParser;
import java.io.*;
import java.nio.file.*;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.util.*;
import java.util.zip.ZipFile;

class ApkView {
    record Request(String mode, String query, String kind, int offset) {}
    static final Gson gson = new Gson();
    final List<Map<String,Object>> parts = new ArrayList<>();
    final List<Object> rows = new ArrayList<>();
    final Map<String,Integer> kinds = new TreeMap<>();
    final Request q;
    int matches;

    ApkView(Request request) { q = request; }

    static String digest(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }

    static Map<String,Object> certificate(X509Certificate cert) throws Exception {
        var key = cert.getPublicKey();
        var item = new LinkedHashMap<String,Object>();
        item.put("sha256", digest(cert.getEncoded()));
        item.put("publicKeySha256", digest(key.getEncoded()));
        item.put("keyAlgorithm", key.getAlgorithm());
        item.put("certificateAlgorithm", cert.getSigAlgName());
        item.put("subject", cert.getSubjectX500Principal().getName());
        item.put("issuer", cert.getIssuerX500Principal().getName());
        item.put("serialHex", cert.getSerialNumber().toString(16));
        item.put("notBefore", cert.getNotBefore().toInstant().toString());
        item.put("notAfter", cert.getNotAfter().toInstant().toString());
        return item;
    }

    static void signatures(File file, Map<String,Object> part) throws Exception {
        var v = new ApkVerifier.Builder(file).build().verify();
        part.put("schemes", Map.of("v1",v.isVerifiedUsingV1Scheme(),"v2",v.isVerifiedUsingV2Scheme(),
            "v3",v.isVerifiedUsingV3Scheme(),"v3.1",v.isVerifiedUsingV31Scheme()));
        part.put("errors", v.getAllErrors().stream().map(e -> e.getIssue().name()).distinct().limit(64).toList());
        part.put("warnings", v.getWarnings().stream().map(e -> e.getIssue().name()).distinct().limit(64).toList());
        var signers = new ArrayList<>();
        var lineage = new ArrayList<>();
        if (v.isVerified()) {
            for (var c : v.getSignerCertificates()) signers.add(certificate(c));
            var history = v.getSigningCertificateLineage();
            if (history != null)
                for (var c : history.getCertificatesInLineage()) lineage.add(certificate(c));
        }
        part.put("sourceStampVerified", v.isSourceStampVerified());
        var stamp = v.getSourceStampInfo();
        if (stamp != null) {
            part.put("sourceStampStatus", stamp.getSourceStampVerificationStatus().name());
            if (v.isSourceStampVerified() && stamp.getCertificate() != null)
                part.put("sourceStamp", certificate(stamp.getCertificate()));
        }
        part.put("signers", signers);
        part.put("lineage", lineage);
        part.put("verified", v.isVerified() && !signers.isEmpty());
    }

    void resources(File file, int index, Map<String,Object> part) throws Exception {
        try (var zip = new ZipFile(file); var jadx = new JadxDecompiler()) {
            var entry = zip.getEntry("resources.arsc");
            part.put("hasTable", entry != null);
            if (entry == null) return;
            if (entry.getSize() > 64L << 20) throw new IOException("Resource limit");
            // Preserve duplicate and obfuscated names from the table. The ID disambiguates them.
            var parser = new ResTableBinaryParser(new RootNode(jadx), true);
            try (var stream = zip.getInputStream(entry)) {
                byte[] bytes = stream.readNBytes((64 << 20) + 1);
                if (bytes.length > 64 << 20) throw new IOException("Resource limit");
                parser.decode(new ByteArrayInputStream(bytes));
            }
            var table = parser.getResStorage();
            var values = new ValuesParser(parser.getStrings(), table.getResourcesNames());
            String query = q.query.toLowerCase(Locale.ROOT);
            int count = 0;
            for (var r : table.getResources()) {
                count++;
                String type = r.getTypeName();
                kinds.merge(type, 1, Integer::sum);
                if (!q.kind.isEmpty() && !q.kind.equals(type)) continue;
                String id = "0x" + HexFormat.of().toHexDigits(r.getId());
                String value = Objects.toString(values.getValueString(r), "");
                if (!query.isEmpty() && !(id + " " + type + "/" + r.getKeyName() + " " + r.getConfig() + " " + value)
                        .toLowerCase(Locale.ROOT).contains(query)) continue;
                if (++matches <= q.offset || rows.size() >= 80) continue;
                var row = new LinkedHashMap<String,Object>();
                row.put("part",index);
                row.put("id",id);
                row.put("type",type);
                row.put("name",r.getKeyName());
                row.put("config",r.getConfig());
                row.put("package",r.getPkgName());
                int n = Math.min(value.length(),4096);
                if (n > 0 && Character.isHighSurrogate(value.charAt(n - 1))) n--;
                row.put("value",value.substring(0,n));
                row.put("truncated",n < value.length());
                if (r.getNamedValues()!=null) row.put("items",r.getNamedValues().size());
                rows.add(row);
            }
            part.put("entries",count);
        }
    }

    public static void main(String[] args) throws Exception {
        var q = gson.fromJson(Files.readString(Path.of("request.json")), Request.class);
        var view = new ApkView(q);
        for (int i=0; i<Integer.parseInt(args[0]); i++) {
            var file = new File(i + ".apk");
            var part = new LinkedHashMap<String,Object>();
            try {
                if (q.mode.equals("apk_certificates")) signatures(file, part);
                else view.resources(file, i, part);
            } catch (Exception | StackOverflowError e) {
                part.put("failure",e.getClass().getSimpleName());
            }
            view.parts.add(part);
        }
        var result = new LinkedHashMap<String,Object>();
        result.put("parts",view.parts);
        if (q.mode.equals("apk_resources")) {
            result.put("kinds",view.kinds);
            result.put("matches",view.matches);
            result.put("rows",view.rows);
        }
        Files.writeString(Path.of("result.json"),gson.toJson(result));
    }
}
