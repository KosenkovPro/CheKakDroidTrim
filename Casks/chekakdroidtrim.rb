cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "3.1.0"
  sha256 arm:   "6afae66febded01e392c4ab7d46e20a314f1cf1cb49c18408d6584757e1af43c",
         intel: "178bca652ed1ffa274aefcf3bb1061d27c283d97230a6b8df956a5cd8f6e1a3a"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
