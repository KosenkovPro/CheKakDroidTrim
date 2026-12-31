cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.6.0"
  sha256 arm:   "dae6686e30c0e2603f432df2fbf98ec18f83163a67f4cc56c2b61ce50bf06928",
         intel: "1664e8da1de21f0d02f9e64070330811c897573c37292a79789a8941c8e9c89c"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
