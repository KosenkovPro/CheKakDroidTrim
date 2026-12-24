import com.android.bundle.Commands.BuildApksResult;
import java.nio.file.Files;
import java.nio.file.Path;

// Two synthetic indexes over the same signed APKs. The second filters out
// the only density provider by an unrelated locale constraint.
class SplitRulesScenario {
    public static void main(String[] args) throws Exception {
        var index = BuildApksResult.newBuilder().setPackageName("org.trim.lab0");
        var set = index.addVariantBuilder().addApkSetBuilder();
        set.getModuleMetadataBuilder().setName("base").setDeliveryTypeValue(1).setModuleTypeValue(1);
        for (String[] part : new String[][]{
                {"typed-base", ""}, {"typed-abi", "config.x86"}, {"typed-density", "config.hdpi"}}) {
            var file = set.addApkDescriptionBuilder().setPath(part[0] + ".apk");
            file.getSplitApkMetadataBuilder().setSplitId(part[1]).setIsMasterSplit(part[1].isEmpty());
        }
        Files.write(Path.of(args[0]), index.build().toByteArray());
        set.getApkDescriptionBuilder(2).getTargetingBuilder().getLanguageTargetingBuilder().addValue("fr");
        Files.write(Path.of(args[1]), index.build().toByteArray());
    }
}
