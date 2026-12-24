// Generate independent protobuf inputs and expected results using bundletool.
import com.android.bundle.Devices.DeviceSpec;
import com.android.bundle.Targeting.*;
import com.android.tools.build.bundletool.device.MultiAbiMatcher;
import java.util.Base64;

class MultiAbiCases {
    public static void main(String[] args) {
        String[] abis = {"armeabi-v7a", "arm64-v8a", "x86", "x86_64"};
        int[] aliases = {2, 3, 4, 5};
        for (int device = 1; device < 16; device++) {
            DeviceSpec.Builder spec = DeviceSpec.newBuilder();
            for (int i = 0; i < 4; i++)
                if ((device & (1 << i)) != 0) spec.addSupportedAbis(abis[i]);
            MultiAbiMatcher matcher = new MultiAbiMatcher(spec.build());
            for (int value = 1; value < 16; value++) {
                MultiAbiTargeting.Builder target = MultiAbiTargeting.newBuilder();
                for (int candidate = 1; candidate < 16; candidate++) {
                    MultiAbi.Builder group = MultiAbi.newBuilder();
                    for (int i = 0; i < 4; i++)
                        if ((candidate & (1 << i)) != 0)
                            group.addAbi(Abi.newBuilder().setAliasValue(aliases[i]));
                    if (candidate == value) target.addValue(group);
                    else target.addAlternatives(group);
                }
                MultiAbiTargeting t = target.build();
                var b64 = Base64.getEncoder();
                System.out.println(String.join(",", spec.getSupportedAbisList()) + " "
                    + matcher.matchesTargeting(t) + " "
                    + b64.encodeToString(VariantTargeting.newBuilder().setMultiAbiTargeting(t).build().toByteArray()) + " "
                    + b64.encodeToString(ApkTargeting.newBuilder().setMultiAbiTargeting(t).build().toByteArray()));
            }
        }
    }
}
