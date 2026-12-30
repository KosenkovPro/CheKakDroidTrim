cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.0.1"
  sha256 arm:   "a033e7517467c6462063cf6ec5465d575e24a71022dc67277131fa988a9a9e1e",
         intel: "bac166ab8b8e23847a2e2951d655eec765f36a6f27f6663fb1791afb69c6e399"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
