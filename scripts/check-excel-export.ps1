# Success metric "Kecocokan ekspor" (PRD Section 9, T-54), the Excel half: opens the
# fixed test files in the Excel on this computer and compares every cell with
# src-tauri/src/export/fixtures/expected.json.
#
#   powershell -ExecutionPolicy Bypass -File scripts\check-excel-export.ps1
#
# Each file is opened like a double click: Excel splits the columns at the list
# separator of the Windows region settings and guesses what each cell is. So only the
# two files with that separator can be checked on one computer; for the other two,
# change the list separator in the region settings and run the script again.
#
# Works on copies; nothing in the project is changed. Close Excel first.

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$fixtures = Join-Path $PSScriptRoot "..\src-tauri\src\export\fixtures"
$expected = Get-Content (Join-Path $fixtures "expected.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$work = Join-Path ([System.IO.Path]::GetTempPath()) ("slreader-excel-" + [guid]::NewGuid())
New-Item -ItemType Directory $work | Out-Null

function Format-Cell($text) { "$text" -replace "`r", "\r" -replace "`n", "\n" -replace "`t", "\t" }

# Compares a sheet with the expected rows and prints what differs. Returns the count.
function Compare-Sheet($sheet, $rows) {
    $differences = 0
    $used = $sheet.UsedRange
    $height = $used.Row + $used.Rows.Count - 1
    $width = $used.Column + $used.Columns.Count - 1
    if ($height -ne $rows.Count -or $width -ne $rows[0].Count) {
        Write-Host "    size: expected $($rows.Count) rows x $($rows[0].Count) columns, got $height x $width"
        $differences++
    }
    for ($r = 0; $r -lt $rows.Count; $r++) {
        for ($c = 0; $c -lt $rows[$r].Count; $c++) {
            $cell = $sheet.Cells.Item($r + 1, $c + 1)
            $want = [string]$rows[$r][$c]
            $got = [System.Convert]::ToString($cell.Value2, [cultureinfo]::InvariantCulture)
            $address = $cell.Address($false, $false)
            if ($cell.HasFormula) {
                Write-Host "    $address RUNS AS A FORMULA: $(Format-Cell $cell.Formula)"
                $differences++
            }
            # A line break inside a cell may be kept as CR LF or as LF.
            elseif (($got -replace "`r`n", "`n") -cne $want) {
                Write-Host "    $address expected [$(Format-Cell $want)] shown [$(Format-Cell $cell.Text)]"
                $differences++
            }
        }
    }
    return $differences
}

$excel = New-Object -ComObject Excel.Application
$results = @()
try {
    $excel.Visible = $false
    $excel.DisplayAlerts = $false
    # 5, 3: the list and decimal separators Excel takes from Windows.
    $listSeparator = $excel.International(5)
    Write-Host "Excel $($excel.Version), list separator '$listSeparator', decimal separator '$($excel.International(3))'"
    $missing = [Type]::Missing

    foreach ($kind in "decisions", "extraction") {
        foreach ($name in "semicolon", "comma") {
            $separator = @{ semicolon = ";"; comma = "," }[$name]
            $file = "$kind-$name.csv"
            $copy = Join-Path $work $file
            Copy-Item (Join-Path $fixtures $file) $copy
            $rows = $expected.$kind

            if ($separator -ne $listSeparator) {
                $results += "${file}: not checked (the list separator of this computer is '$listSeparator')"
                continue
            }
            Write-Host "`n$file"
            # The 14th argument, Local, follows the Windows region settings.
            $book = $excel.Workbooks.Open($copy, 0, $true, $missing, $missing, $missing, $missing,
                $missing, $missing, $missing, $missing, $missing, $false, $true)
            $count = Compare-Sheet $book.Worksheets.Item(1) $rows
            $results += "${file}: $count difference(s)"
            $book.Close($false)
        }
    }
}
finally {
    $excel.Quit()
    [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($excel)
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
    Start-Sleep -Milliseconds 500
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host "`nSummary"
$results | ForEach-Object { Write-Host "  $_" }
