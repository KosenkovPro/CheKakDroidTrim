cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "1.2.0"
  sha256 arm:   "4655a3dc1ab794c0f89d71af91eb7a29c0d44c19efe0b88bb492c1918004469a",
         intel: "5c5d0ea05061eca54d29e3b21315561a50d288460dba167a208ad638a71dba0e"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
