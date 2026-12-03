# 로컬 확인용 게이트웨이: 내 PC의 Ollama 앞에 colab/gateway.py 를 띄운다.
#   npm run gateway:local          (키 검사 없음, 127.0.0.1 에서만 접속)
#   $env:GATEWAY_KEY="testkey"; npm run gateway:local   (401 테스트 등 키 검사가 필요할 때)
# 웹앱에서 '로컬' 프로필 → 주소 http://127.0.0.1:8010/v1, 모델 qwen3.5:4b
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$py = Join-Path $root ".venv\Scripts\python.exe"

if (-not (Test-Path $py)) {
  Write-Host "가상환경이 없습니다. 먼저 설치하세요:" -ForegroundColor Yellow
  Write-Host "  py -3 -m venv .venv"
  Write-Host "  .venv\Scripts\python.exe -m pip install -r colab\requirements-local.txt"
  exit 1
}

# Ollama 확인
try {
  $tags = Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 3
  Write-Host ("Ollama 모델: " + (($tags.models | ForEach-Object { $_.name }) -join ", "))
} catch {
  Write-Host "Ollama(127.0.0.1:11434)가 응답하지 않습니다. Ollama 앱을 켜거나 'ollama serve'를 실행하세요." -ForegroundColor Yellow
  exit 1
}

$env:UPSTREAM_BASE = if ($env:UPSTREAM_BASE) { $env:UPSTREAM_BASE } else { "http://127.0.0.1:11434/v1" }
$env:EMBED_DEVICE = "cpu"
$env:HOST = "127.0.0.1"
$env:PORT = if ($env:PORT) { $env:PORT } else { "8010" }
$env:PYTHONUNBUFFERED = "1"
$env:PYTHONIOENCODING = "utf-8"
if (-not $env:GATEWAY_KEY) { $env:GATEWAY_KEY = "" }

Write-Host "로컬 게이트웨이: http://127.0.0.1:$($env:PORT)/v1  →  $($env:UPSTREAM_BASE)  (키 검사: $(if ($env:GATEWAY_KEY) {'켜짐'} else {'꺼짐'}))"
& $py (Join-Path $root "colab\gateway.py")
