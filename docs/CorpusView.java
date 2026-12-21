// Test-only adapter for freshly compiled fixtures. No APK, path or descriptor input.
import java.nio.file.*;
import com.google.gson.*;

class CorpusView {
    public static void main(String[] args) throws Exception {
        var gson = new Gson();
        for (int i = 0; i < 18; i++) {
            int dex = i / 6;
            String descriptor = "Llab/Case" + i + ";->value(II)I";
            var query = new MethodView.Request("dex_compare", "", "", descriptor, "auto", dex, 0);
            Files.writeString(Path.of("request.json"), gson.toJson(query));
            MethodView.main(new String[]{"3"});
            EngineView.main(new String[0]);
            for (String file : new String[]{"result", "engines"})
                Files.move(Path.of(file + ".json"), Path.of(file + i + ".json"));
        }
    }
}
