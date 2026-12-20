cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "1.3.0"
  sha256 arm:   "ab0d6ad84db364e607486ad695051fe4c37ecfeaf1f9f74b3831c520841253e7",
         intel: "9fe555deb89d08102c5d2946428c152258cbaffdc4b7632d0e6a5dcd2c307e03"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
