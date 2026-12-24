import com.android.bundle.Commands.BuildApksResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.zip.ZipFile;

// Only alter the delivery metadata of the locally generated photos module.
class DeliveryScenario {
    public static void main(String[] args) throws Exception {
        try (ZipFile zip = new ZipFile(args[0])) {
            var toc = BuildApksResult.parseFrom(zip.getInputStream(zip.getEntry("toc.pb"))).toBuilder();
            int edited = 0;
            for (var variant : toc.getVariantBuilderList()) {
                for (var set : variant.getApkSetBuilderList()) {
                    var module = set.getModuleMetadataBuilder();
                    if (!module.getName().equals("photos")) continue;
                    var targeting = module.getTargetingBuilder();
                    targeting.getUserCountriesTargetingBuilder().addCountryCodes("DE").addCountryCodes("AT");
                    targeting.getDeviceGroupTargetingBuilder().addValue("tablet").addValue("phone");
                    edited++;
                }
            }
            if (edited == 0) throw new AssertionError("Photos fixture missing");
            Files.write(Path.of(args[1]), toc.build().toByteArray());
        }
    }
}
