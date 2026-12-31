cask "chekakdroidtrim" do
  arch arm: "aarch64", intel: "x64"

  version "2.5.0"
  sha256 arm:   "fa4b2313a60c687cd5492eb02ab047862f066d780461af7651fb37a683fa8185",
         intel: "dc64d9e3ada90aa454b97145722cd512958d6d91da142312e8bf4d0589cbbc22"

  url "https://github.com/KosenkovPro/CheKakDroidTrim/releases/download/v#{version}/CheKakDroidTrim_#{version}_#{arch}.dmg"
  name "CheKakDroidTrim"
  desc "Manage Android system apps through ADB with local MCP support"
  homepage "https://kosenkovpro.github.io/CheKakDroidTrim/"

  app "CheKakDroidTrim.app"
end
