@echo off
rem PremovedTactics: verifica nivelul C cu Stockfish, apoi reface puzzle-urile din public\puzzle-data.
rem Se poate opri oricand (Ctrl+C); rulat din nou, continua de unde a ramas.
rem Datele stau langa repo, in ..\PremovedTactics-data; Stockfish e cel din PremovedPrep-App.
cd /d "%~dp0.."
set DATA=..\PremovedTactics-data\rezultate
python tools\verify_c.py run %DATA%\nivel_C_candidati_euristic.csv %DATA%\verificare_C.csv ..\PremovedPrep-App\resources\engines\stockfish.exe || goto :eof
python tools\verify_c.py merge %DATA%\nivel_C_candidati_euristic.csv %DATA%\verificare_C.csv %DATA%\nivel_C_verificat.csv || goto :eof
python tools\build_puzzle_data.py %DATA%\nucleu_premove_A2plus_si_B.csv %DATA%\nivel_C_verificat.csv public\puzzle-data --exclude public\ladder-data\ids.txt
pause
