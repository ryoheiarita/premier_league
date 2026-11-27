@echo off
rem 試合前・開始・ハーフタイム・終了を自動反映する常駐。
rem この PC（Windows）が自動更新の担当。タスクスケジューラに「ログオン時に実行」で登録する。
rem   schtasks /create /tn PL2627Watch /tr "<リポジトリ>\tools\watch.cmd" /sc onlogon
rem   --deploy を外すと data\ の更新だけ行い、Cloudflare Pages への反映はしない。
cd /d "%~dp0.."
node tools\fetch-matches.js --watch --deploy
