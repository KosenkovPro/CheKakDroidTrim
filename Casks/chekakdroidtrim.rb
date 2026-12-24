cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "1.7.0"
  sha256 arm:   "b843e0ce61fadfa3cf211423bc60e51d8c0b8829c831682e6cbc020716726618",
         intel: "0e6535a82ed52448339194d79d9ccb8690e0c216dbf2e75b5537186afef9fa5d"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
