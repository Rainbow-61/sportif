@echo off
echo ====================================
echo 清理所有 VCF 文件和分析记录
echo ====================================
echo.
echo 警告：此操作将删除所有已上传的 VCF 文件和分析记录！
echo 用户账号将保留。
echo.
pause
echo.

python cleanup_vcf_files.py

echo.
pause
