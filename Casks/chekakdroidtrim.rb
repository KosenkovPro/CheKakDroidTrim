cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.11.0"
  sha256 arm:   "d50a9ba92e4a6bd2ed9bcad8161d600a0318729bc6a4a1a5dd0e397e9f89133a",
         intel: "d14b6b2caa35dee1de5e681f9a72337bac4032e671250c8d044d41f69539945d"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
