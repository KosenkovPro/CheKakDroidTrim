cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.1.0"
  sha256 arm:   "6ff307de5dcc557eb4c150034daf52bf2f76a6fa9af1f3d8b4e9b2f4ef2af9b8",
         intel: "3d882845aa589b47710fa5a63ee8c2e424cfc60c9bdabe4f66ed45a0ceb32e62"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
