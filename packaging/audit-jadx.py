"""Match classes and notice bytes in JADX against pinned standalone artifacts."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import runpy
from zipfile import ZipFile

ref = runpy.run_path(str(Path(__file__).with_name("audit-jar-references.py")))
REPORT = Path(__file__).resolve().parents[1] / "docs/DEX-JADX.json"
PINS = (
    ("com.android.tools:r8:9.5.33", 7852,
     "9743e95de295fb6f5490e21da26536e4d0921809511423122ff20328a572e7f5",
     "d53ad84e26c6daf4d8900a9460482be278c77d70bb8f3db8d0bff5ec6dc8ddab"),
    ("com.android.tools.build:bundletool:1.18.3", 7426,
     "ccad18514fd97db010856b2bbed40f481f8ba9349368c97ae54d72e3567d0171",
     "fa674b39b96cae98015f3850f366cfeb00fe6c7aea2d90b20c017b90e0996dae"),
    ("io.reactivex.rxjava3:rxjava:3.1.12", 1757,
     "1808a433ef55dcc2965523e512ab914a5d0d727228a2683ed7559d7cccf44e37",
     "72126bafb80a12c7b558524d091923e69612383c4741acb7e00c35c9b0546b34"),
    ("com.github.akarnokd:rxjava3-swing:3.1.1", 114,
     "d87dd3e57617794c48464d65a6fa7790259a99b7a6f59d067a287eddfabd3f0c",
     "c8bed607a570790a38b260754d35f96cec30fea3d3f85e687145ce339b77310e"),
    ("net.fabricmc:mapping-io:0.9.2", 126,
     "da2195f6c85463c7ece951fffb211c7ffda8d2d29cf2a887fe76bcc4f1a2c5ec",
     "c0f010499293a1f434d58b8078dc8637c8ab2f670a127dc68129f2b44ea33bc8"),
    ("com.formdev:flatlaf:3.8", 369,
     "8d8489dee6b9512a669be7670fd2d010f6a7dcfb23b622329ce3c61f8529e76b",
     "af479367db465c8a8c480ab497791a85b9f8f88ffec6d19bef019578c4867dae"),
    ("com.formdev:flatlaf-extras:3.8", 83,
     "37b86588d190bfcc669b4bf2f038aaf17eb6a31bcb2eb6303ac6637604db5b03",
     "0b5a03476667ea37a73414c0cbb236974c68c34bf92c758e6f885069c063e057"),
    ("com.formdev:flatlaf-intellij-themes:3.8", 50,
     "07c46fa98384acef409dc97713bddc9d3029cb16e20fbd2f1e80a5ca7ced3ea7",
     "25439225bacff807e95b074ef8f1c18b614190ff0d23587e5379d8b705fbe825"),
    ("org.jetbrains.kotlin:kotlin-metadata-jvm:2.4.21", 493,
     "848e8db928d4265c0302ddb95544eb127b52b0be13bd724b31dbee6bc16d8223",
     "d8d69f86ae93f654514c6635a31172ef7b2e70d040f3b8565a77f3755fe997cb"),
    ("org.jetbrains.kotlin:kotlin-stdlib:2.4.21", 994,
     "bd8250210584cb659847dce9cda660f8e9906e5def7fbebcea93dc6dcb6a88a3",
     "b92b23ec9c444b2578b9852447565efc72c24b3ea77b4c3bf4e644f685eeef07"),
    ("org.jetbrains.kotlin:kotlin-reflect:2.4.21", 2401,
     "7c9e8bda3cafa85b65692065acd22578b2843292b4e4baa8361bdc9175746e88",
     "ed535d321580ccad0f8454381126297130f1aa82c53322e11f49f93a18f75b64"),
    ("io.github.oshai:kotlin-logging-jvm:8.0.7", 64,
     "12e83ea244c8a6974f045e0591abf37ce30c735d0f9919f1d24045eedcf8fef4",
     "feda82227990ec0a9975966cfe3e510350e7c95370a2465b4d6b0aaf02f0ac33"),
    ("antlr:antlr:2.7.7", 224,
     "88fbda4b912596b9f56e8e12e580cc954bacfb51776ecfddd3e18fc1cf56dc4c",
     "100f793ba27f8b4e4204edb46171ebf36e54e0f94cfc02527fea07a0bb1fceb7"),
    ("ch.qos.logback:logback-classic:1.6.7", 179,
     "23c22387c0cec7ef3a8fe75fc9a443b87a9c88a57b30d441f92f20a843626ad8",
     "dc46beab497166b1be2662ac295f70563eb652abba71a291c9a121e0eda3ca8a"),
    ("ch.qos.logback:logback-core:1.6.7", 484,
     "1762e3b6cb3af6931ae6a9fcec05fb1176c044993e7cb423a365d842fd49e4f8",
     "3e20d23cd7a17fd5738cb752ae8190f5f74b2bfbdd48f2b372ddac849077e487"),
    ("com.android.tools.build:aapt2-proto:9.2.1-15009934", 268,
     "2335bab7fd8269ee98d3843410c4a5553d31dd71f9a22f49b21a676d3139c882",
     "78c989751e91958168b9b7aa6ab75b0ee2e31d743959ca88fa1fccac4595d00f"),
    ("com.android.tools.build:apksig:9.5.1", 267,
     "7ae2e5980c77d853e3513074ee7c822bbdcdcde1668889d17faa7fe8bc8aa821",
     "20cac2ad75a3f3a215de725fdebc0c9870317b11dcb43091442ce5ca8d7f7096"),
    ("com.android.tools.smali:smali-baksmali:3.0.10", 76,
     "7d6578dfe5c44f1984b64268e91834432b0942d49e08186a501039dd92b58213",
     "8824f79370018120f365ac3c0a6c45d035d0e50f58dbc37add0d3f4335d53ce3"),
    ("com.android.tools.smali:smali-dexlib2:3.0.10", 992,
     "688dee6a46962a4dd1774b64be926534b0b6504bfd5d5c9f89c0f5af284f50c1",
     "9c6021368f139a6810ed2b9d09cb42bbcfc8d3981ae574d4aa0f161eae818bcc"),
    ("com.android.tools.smali:smali-util:3.0.10", 16,
     "cc2ef8349765644e4b15371f2c9f77d69b5412a094a38fe5fd992a124b7322fe",
     "4a1361e30b97b311482f3798e4d4c9ef282873b65629d017aabc760a3919b240"),
    ("com.android.tools.smali:smali:3.0.10", 155,
     "b54c34f7a1b769b1e637f8a26909c68f399c273f3e5cde3e308e91107c135305",
     "57cabb02cf8b1fff0f7a271970ed7c8c86d6583f9c6fb99f7aef110620dc0c82"),
    ("com.eclipsesource.j2v8:j2v8_linux_x86_64:4.6.0", 77,
     "5664ef83b026b061275ef0911016c2c7cbd245eea00d78b44e8e32aa38a710ea",
     "31b7b6ebfa47ccfc78b5ae426f4a58114a622c949e351b26301c7b80b5558632"),
    ("com.eclipsesource.j2v8:j2v8_win32_x86_64:4.6.0", 77,
     "878c8906838bbfbeb1c7782e022596a2e35371323a0a387bb974a6407378f313",
     "a0252056b3fc320bc6e6beb2cc2705a0c3d80afb8e83faa72a58fe7489accb2e"),
    ("com.fifesoft:autocomplete:4.0.0", 89,
     "c5be84b41cdb02046095f72355ef2a3176cef3b74656c898d9c8c6991646812c",
     "9cf9234862791f10148e0ac90e30077cd3d48db01cd78bcc141694a0d408d711"),
    ("com.fifesoft:rsyntaxtextarea:4.0.2", 364,
     "8a78660661cd16d1cd74152e08472e57ac7905d9133d38fe80f02406c958ca92",
     "9462e04762c5869934d93e7b11c398d54e0844014892499c40355b69d93cd112"),
    ("com.formdev:flatlaf-fonts-inter:4.1", 1,
     "053f7274d6489900e53d4ad397323440428733a41b7fe2f642daf3feb7c730e8",
     "584f521ce3d5ed45262bb3f1f0ed640c648814d5a2c835791733e40afd76180d"),
    ("com.formdev:flatlaf-fonts-jetbrains-mono:2.304", 1,
     "bc8e93479960b2a5e3b45fe724e16439a69f28cc43cac3a2b87b7f7f325fd3a5",
     "1696a9448efc5fac16dca3976c8f2def6585185f9259c551aa5274dabd8190b6"),
    ("com.github.weisj:jsvg:2.2.0", 576,
     "abc17a201f9cba7f690f1f68e9c0e9dacf225a8727922226b2b480c0d11c99e9",
     "b13b1a439e8d7cf034ba2fe964e622ea7d03f97a80bca357e72480c0c71a7a1d"),
    ("com.google.code.findbugs:jsr305:3.0.2", 35,
     "766ad2a0783f2687962c8ad74ceecc38a28b9f72a2d085ee438b7813e928d0c7",
     "19889dbdf1b254b2601a5ee645b8147a974644882297684c798afe5d63d78dfe"),
    ("com.google.code.gson:gson:2.15.0", 220,
     "96d3dd843dc2911de01cdabcd50064cb9e860353102a0a78c96fd833d396fc7d",
     "426bc968a4e521865a58dd17a60389fed6195a1c357e3eb8bcb7cae31387bcae"),
    ("com.google.errorprone:error_prone_annotations:2.50.0", 29,
     "4667724877f1d37a689202da191e23efa7657c62eef93ccdac406eccfe5cdd0a",
     "71a0680d277324bab46bec4b00f6f111c1b794a931d0d8cda79bcb9246982f92"),
    ("com.google.guava:failureaccess:1.0.1", 2,
     "a171ee4c734dd2da837e4b16be9df4661afab72a41adaf31eb84dfdaf936ca26",
     "e96042ce78fecba0da2be964522947c87b40a291b5fd3cd672a434924103c4b9"),
    ("com.google.guava:guava:31.1-android", 1941,
     "32ac2ed709d96d278b5d2e3e5cea178fa4939939c525fb647532f013308db309",
     "66292995644e95537ee97a89e8990171d8f3c26acf984830a7791997073d451d"),
    ("com.google.j2objc:j2objc-annotations:1.3", 12,
     "21af30c92267bd6122c0e0b4d20cccb6641a37eaf956c6540ec471d584e64a7b",
     "5faca824ba115bee458730337dfdb2fcea46ba2fd774d4304edbf30fa6a3f055"),
    ("com.google.protobuf:protobuf-java:3.25.9", 735,
     "df18b719cd0c5a11e569013216cc9de47a0a954adeede685c0f98ce4c42d4d1a",
     "4c98acedff42655c542276f4025a16a26aa213decb2fbb925f20886d67ce38b6"),
    ("com.jakewharton.android.repackaged:dalvik-dx:16.0.1", 606,
     "1e4b645628e3bdb097b5331d669e177ef235a551582a8c646dbe36865e541907",
     "1c54fd741965f313e6d20db11556bb8cce2ff3b86c838f58cd0ea2b310cac51c"),
    ("com.twelvemonkeys.common:common-image:3.15.3", 49,
     "702f6edcbc91046c8a41c15d3a35e19aa3196536507169654370e3467e48c481",
     "c97f512dfd41f884e9244fa0432dec6a6e9e5b974c1365501791ac6d59ecdd14"),
    ("com.twelvemonkeys.common:common-io:3.15.3", 61,
     "f5a164b4868ccef6baee5139d99b1b299fcc8f809dec882435b9a8fd61d473d3",
     "69466c4c0a5a642f813f100b8f6c8961bbdfa8d3b5d3ec99cfe6011096ad9c1e"),
    ("com.twelvemonkeys.common:common-lang:3.15.3", 101,
     "24454ab8b23d8aaf54bb3a54e2187fdb5d96561905157852bdf75dddb730f426",
     "8d4f31741d7b34d64b454f695ecb2059a3e1e8c9b1b0e7c0d522dd54d3105bfd"),
    ("com.twelvemonkeys.imageio:imageio-core:3.15.3", 91,
     "14d96b09384c48484b376127a0338f66875e94a67c99a3e94440a724bf1e0f09",
     "f3681a86b9cad93526ba9844e9711e2570ac295e459e358402de68bafc942253"),
    ("com.twelvemonkeys.imageio:imageio-metadata:3.15.3", 56,
     "24cdb4d24b3711026a220fc1c20557c82933662967803faada7c021d7caf6ff5",
     "9e2601f31beb1c19703a9c21fabc5d7dbb9773944fd862b198ed5f63e31affed"),
    ("com.twelvemonkeys.imageio:imageio-webp:3.15.3", 39,
     "70d8fe5daddcdebfc3f548014bc8bb00dfee10d082c303e77c0fd5b177cf50b2",
     "c3a25d8372a2ea59c3b954d062ef6448538abf0582d8863e3c2325e412a67e4e"),
    ("commons-io:commons-io:2.22.0", 428,
     "2b9a7b1f726fb86216dbd2c8321eabe0221dbd5b1be81c18e1cb53811b104758",
     "6425cec0ea760035efa77277de85f89fa6dbed147ab3dd95b8d2cbc55340accf"),
    ("guru.nidi.com.kitfox:svgSalamander:1.1.3", 190,
     "ad12ea694ebec5b50b10322e72b7e2cfb6d1689f5ba0bcd58b08f02c1f50c765",
     "b680dcf7691ee0bd20a3acad4522ee4a63e64a77effa436e5058e23e2f88d6d3"),
    ("guru.nidi:graphviz-java:0.18.1", 180,
     "cbface357ab9c27cc8926ae8653de48a0880ca5d3532b53a06c0dec2f6e02921",
     "652ad82dfca92d4f71cb8fa1729ddac6924014d04b57b26765486508621c4e6f"),
    ("hu.kazocsaba:image-viewer:1.2.3", 52,
     "c2a34b75d2caf1a95f8cc19719a9ba30d1096618bdb087b3db6ffc10bac05229",
     "ed67affe1ec4edc19818a86a499a9ef037d6ba37f7185bd305bb3ada8b5ffaac"),
    ("io.get-coursier.jniutils:windows-jni-utils:0.5.0", 10,
     "57edb0829e4eb8f7f12b4d8788e42cb900b75a28eb3d3948935f9bd2beb3ea40",
     "d3c5cdfd797847448707d969ffd6dd7db08f29e2be70f1f0c52003389760e73d"),
    ("io.get-coursier.util:directories-jni:0.2.0", 1,
     "b8071f7b81633366a0fea5019e90b28957f915d42e26fb2601780a5f0165bced",
     "e4af07594a4915395544e12416665a16369a9b7811d68a6ecfbeab984675841a"),
    ("io.get-coursier.util:directories:0.2.0", 15,
     "2dd4fb6de8400a8ff44a2a96c7ef4af30f7103a5c8e7d40e169198864904da3d",
     "0fa09a6dd562622187741173c0edec4cc6c0d998696e8a43984c07de812114ff"),
    ("io.github.skylot:jdwp:2.0.0", 294,
     "674d69889c2949cf88fcc206af7f2eafb153316b32e46ccef13cf9151c378eac",
     "dad1bafb3db1878be6fdac22ae6fed61a5cddfc397c09aee36e3fc1ca38420c5"),
    ("io.github.skylot:raung-common:0.1.1", 17,
     "6edf3a349db9fdebb5fbb67560be1f70497666c350ec3eaf54d7fcb00de7a481",
     "fcde2c775389e6bb2888431efa9904690825cc18de2b57b9c9938c3a17a8fef2"),
    ("io.github.skylot:raung-disasm:0.1.1", 23,
     "f26401bc7159c301ebfd818699ea104d3affba79d2397e882d0fba29bcfbd2f3",
     "92db3feb4e99279de00c84493c94c986539031f463767bf1eb79f03b29b14323"),
    ("javax.inject:javax.inject:1", 6,
     "91c77044a50c481636c32d916fd89c9118a72195390452c81065080f957de7ff",
     "943e12b100627804638fa285805a0ab788a680266531e650921ebfe4621a8bfa"),
    ("net.arnx:nashorn-promise:0.1.1", 1,
     "1d2d9df4c0450d4fb1ef6dbe8c1d850b7a9a6c92eb6d817b62e4429ea8de4dfe",
     "19922ac69c5f7109af397cba04ab6d66c7f68455547ba22eb49de1bc327a3ff8"),
    ("org.antlr:ST4:4.0.8", 131,
     "58caabc40c9f74b0b5993fd868e0f64a50c0759094e6a251aaafad98edfc7a3b",
     "3c0890dec71174eb3ba3d404ca9e341901ff6b0421808b00713b0dbb1306c17c"),
    ("org.antlr:antlr-runtime:3.5.2", 117,
     "ce3fc8ecb10f39e9a3cddcbb2ce350d272d9cd3d0b1e18e6fe73c3b9389c8734",
     "46a9c2200bb8b12bd7124aa7a5097ff49099908329c851a04cb2051420aa7f25"),
    ("org.antlr:antlr:3.5.2", 317,
     "5ac36c2acfb0a0f3d37dafe20b5b570f2643e2d000c648d44503c2738be643df",
     "065e5e80662feb858795d3c01f7714247bdd319459705ee13b1a4b1968fa22e4"),
    ("org.antlr:stringtemplate:3.2.1", 60,
     "f66ce72e965e5301cb0f020e54d2ba6ad76feb91b3cbfc30dbbf00c06a6df6d7",
     "b45e82655aa5a48f33d13a43e4345426b156335b35e24b5aea12db5823c16a16"),
    ("org.apache.commons:commons-exec:1.3", 37,
     "cb49812dc1bfb0ea4f20f398bcae1a88c6406e213e67f7524fb10d4f8ad9347b",
     "82827f6019c0f71bd74fba886ab337ff6da291f63df9723379a209d6ad3b44f8"),
    ("org.apache.commons:commons-lang3:3.22.0", 444,
     "2ea88052c8662bf51874f4159467ba24b040b22dfd54d2596e11936896c76192",
     "f2d1b011aa010af1b40c7c7ac3067914ca101f13da7f9cf6fc6771c8a9e82518"),
    ("org.apache.commons:commons-text:1.15.0", 168,
     "58d2da30f058512a1e7f914e39241deca4dff5c27a085b4ed2faa9e7208067f6",
     "5e5168687bcedaea2aa8556b8b32f5afa08efcbc31d11b947c8676987bc9d239"),
    ("org.checkerframework:checker-qual:3.12.0", 333,
     "ff10785ac2a357ec5de9c293cb982a2cbb605c0309ea4cc1cb9b9bc6dbe7f3cb",
     "775b7ae36e62820b3b86dc1aa39af37c0ac4b85ff48f7fe485a922a2790f46b9"),
    ("org.drjekyll:fontchooser:3.1.0", 27,
     "458aa4122e9d94677ccf0b3db99db4312ad49d29fcc6815dfdb887abd9256587",
     "97a2ba182630845d819271cfe863f4f263e81a88790c2ddaa291e9b1db1b85a4"),
    ("org.exbin.auxiliary:binary_data-array:0.2.2", 5,
     "1394a30ba4bc109dc825ff5a3194b211632c71a693f36bc0777ddabf271605dd",
     "92f46327411a30b010df765dbec7e38f9d8313be8ba875f5078058a026fa7a28"),
    ("org.exbin.auxiliary:binary_data:0.2.2", 17,
     "ae002f7032d877561e2ec719dd5da4dac414275a6721eb4cc69d0b028d26958a",
     "10455f7fec8c145bbd0161503555282e4a212a46b6e89d7aaa5079d8f1dc5cd3"),
    ("org.exbin.bined:bined-core:0.2.2", 64,
     "b3611f1d067982af75a8a06de1f0e0382c6abf875ff542ca71eaddc7a8995907",
     "aa2d16181bb1be6a6411794999056e944eb9cb3eacdd2035171b3fd087fea553"),
    ("org.exbin.bined:bined-highlight-swing:0.2.2", 10,
     "9d6161c651a3a2faa189558606830cdd69b4f061d919f55f4a86d4f3d0d457ad",
     "9acbd652774a11012584a44134b0d976c7cdbe12e8a73c38b898624feb008ba1"),
    ("org.exbin.bined:bined-section:0.2.2", 15,
     "5a58180a2cb63ef5d7eb227d3233b05ab90093983e79a76584cc511c936e611b",
     "2149d9085e0b94c02d9525936fe29d7da4b52a6dac7a355ec33d456d06eccc95"),
    ("org.exbin.bined:bined-swing-section:0.2.2", 51,
     "32a8b56e08a0a1a8b6670d68bfd2b4098d1613049016a264d3c4800a964994f7",
     "d62314778c72ff47f0573a106fee87f9060bc2746bd160fee75606ce554dc5f3"),
    ("org.exbin.bined:bined-swing:0.2.2", 68,
     "2ebd4b132d2deeba957877412ec0176e31843e1b3bf5969b1bfb3c8280caab95",
     "6565c6f58e4455cfd9406910591dc772929051de08aa7e3f1b133d9c78522722"),
    ("org.jcommander:jcommander:2.0", 75,
     "62fc1edc0ac44b033d70698443750e36ffeb87386cb1d7b294b0ea34384e122c",
     "a54a0d2f90672c0ddb561ae529800d9b506372a0cd7285b0826e63c316c2e1a0"),
    ("org.jetbrains:annotations:13.0", 32,
     "ace2a10dc8e2d5fd34925ecac03e4988b2c0f851650c94b8cef49ba1bd111478",
     "965aeb2bedff369819bdde1bf7a0b3b89b8247dd69c88b86375d76163bb8c397"),
    ("org.ow2.asm:asm:9.11.1", 40,
     "ae4e6e10d59d0a1500317764b21881ad883f8550e33c66e6142f7032c6fb566c",
     "11fbc3d89590bf8a8c76012d4588aa03aacf54fbacfbe94b1e765a77f86c219a"),
    ("org.reactivestreams:reactive-streams:1.0.4", 13,
     "f75ca597789b3dac58f61857b9ac2e1034a68fa672db35055a8fb4509e325f28",
     "54ba23d87a2d438540c99ef8794a0856fc573a256b498678283c3c67ef18ada8"),
    ("org.slf4j:jcl-over-slf4j:1.7.30", 9,
     "71e9ee37b9e4eb7802a2acc5f41728a4cf3915e7483d798db3b4ff2ec8847c50",
     "16736dd4e71e7097b758be1553506f19a541eeb7766dc36355adaed7a536b455"),
    ("org.slf4j:jul-to-slf4j:1.7.30", 1,
     "bbcbfdaa72572255c4f85207a9bfdb24358dc993e41252331bd4d0913e4988b9",
     "885ce50122d10ae5c78f5f5c938fea9b8b51ab732d367ba9cf59c93e922649d6"),
    ("org.slf4j:slf4j-api:2.0.20", 55,
     "7e1446499b359675d8aabe6af2de86b85e72ae8a2a932c0b40d0e5ba57097439",
     "2e625c3f553cddd49f8554cea9926cbf70673b3d6833464f0c5a02f4d9130594"),
    ("com.google.guava:listenablefuture:9999.0-empty-to-avoid-conflict-with-guava", 0,
     "b372a037d4230aa57fbeffdef30fd6123f9c0c2db85d0aced00c91b974f33f99",
     "18d4b1db26153d4e55079ce1f76bb1fe05cdb862ef9954a88cbcc4ff38b8679b"),
    ("org.webjars.npm:viz.js-graphviz-java:2.1.3", 0,
     "6c1cd06d74fb155b9f9c08e7ab2b0e50509ddad4311ce9a04958bd7a7ba7162c",
     "e662df688ac6a7d18e87ba74de2a48ed8137aa834264851f611bb51b799e3177"),
)


def notices(data):
    def fingerprint(content):
        digest = sha256(content).hexdigest()
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            return digest, None
        normalized = " ".join(text.split())
        return digest, sha256(normalized.encode()).hexdigest() if normalized else None

    with ZipFile(BytesIO(data)) as archive:
        return {name: fingerprint(archive.read(name)) for name in sorted(archive.namelist())
                if not name.endswith(("/", ".class")) and re.search(
                    r"(?:^|[._ -])(?:license|licence|notice|copyright|copying)(?:[._ -]|$)",
                    name.rsplit("/", 1)[-1], re.I)}


def resources(data, metadata_only=False):
    with ZipFile(BytesIO(data)) as archive:
        return {p: sha256(archive.read(p)).hexdigest() for p in sorted(archive.namelist())
                if (metadata_only and not p.endswith("/") and p != "META-INF/MANIFEST.MF")
                or p.lower().endswith((".dll", ".so", ".dylib"))}


def verify_resources(data, installed, metadata_only=False):
    expected = resources(data, metadata_only)
    if metadata_only and not expected:
        raise ValueError("Empty reference artifact")
    with ZipFile(BytesIO(installed)) as archive:
        for path, digest in expected.items():
            if path not in archive.NameToInfo or sha256(archive.read(path)).hexdigest() != digest:
                raise ValueError(f"Different or missing embedded resource: {path}")
    return expected


def match(data, installed, expected, known, *, resource_only=False):
    classes = ref["classes"](data)
    if (resource_only != (expected == 0) or len(classes) != expected
            or not classes.items() <= installed.items()):
        raise ValueError("Unexpected class count or different class bytes")
    checks = [{"path": name, "sha256": digest,
               "matches": [p for p, (d, _) in known.items() if d == digest],
               "formatOnly": [p for p, (d, t) in known.items() if text and t == text and d != digest]}
              for name, (digest, text) in notices(data).items()]
    return set(classes), checks


def export_notices(directory, coordinate, data, checks):
    folder = directory / coordinate.replace(":", "_")
    folder.mkdir()
    with ZipFile(BytesIO(data)) as archive:
        for index, check in enumerate(checks, 1):
            content = ref["pinned"](archive.read(check["path"]), check["sha256"])
            (folder / f"{index:02}.txt").write_bytes(content)
    (folder / "index.json").write_text(json.dumps(checks, indent=2) + "\n", encoding="utf-8")


def scan(root, export=None):
    name = "jadx-1.5.7-all.jar"
    path = root / name
    if path.is_symlink() or path.stat().st_size > 256 << 20:
        raise ValueError("Unexpected JADX archive")
    digest = dict(ref["audit"]["pins"]())[name]
    data = ref["pinned"](path.read_bytes(), digest)
    installed = ref["classes"](data)
    known = notices(data)
    seen = set()
    binaries = set()
    rows = []
    for coordinate, count, jar_sha, pom_sha in PINS:
        group, artifact, version = coordinate.split(":")
        repo = ("https://dl.google.com/dl/android/maven2/" if group.startswith("com.android")
                else "https://repo.maven.apache.org/maven2/")
        url = repo + group.replace(".", "/") + f"/{artifact}/{version}/{artifact}-{version}"
        jar = ref["fetch"](url + ".jar", jar_sha, limit=32 << 20)
        pom = ref["fetch"](url + ".pom", pom_sha)
        names, checks = match(jar, installed, count, known, resource_only=count == 0)
        files = verify_resources(jar, data, count == 0)
        if count:
            binaries.update(files)
        if export is not None and checks:
            export_notices(export, coordinate, jar, checks)
        seen.update(names)
        rows.append(dict(coordinate=coordinate, classes=count, resources=files, jarSha256=jar_sha,
                         pomSha256=pom_sha, notices=checks,
                         licenses=ref["audit"]["pom_metadata"](pom)["directLicenses"]))
        print(coordinate, count, "classes,", sum(bool(x["matches"]) for x in checks),
              "of", len(checks), "notice files identical")
    print(len(seen), "of", len(installed), "distinct base classes matched")
    remaining = set(installed) - seen
    if any(not p.startswith("jadx/") for p in remaining) or binaries != set(resources(data)):
        raise ValueError("Unmatched classes outside jadx/ or unmatched native libraries")
    print(len(binaries), "native libraries matched")
    return dict(archive=name, sha256=digest, classes=len(installed), matched=len(seen),
                remainingJadxClasses=len(remaining), nativeLibraries=len(binaries), artifacts=rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--export", type=Path, help="New directory for original notice bytes")
    args = parser.parse_args()
    if args.export:
        args.export.mkdir()
    report = scan(args.root, args.export)
    if args.write:
        REPORT.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    elif report != json.loads(REPORT.read_text(encoding="utf-8")):
        raise SystemExit("Unexpected JADX inventory")
    elif args.export:
        (args.export / REPORT.name).write_bytes(REPORT.read_bytes())
