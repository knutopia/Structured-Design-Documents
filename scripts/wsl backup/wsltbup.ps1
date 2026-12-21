# WSL Ubuntu Backup Script
# Creates a tarball backup of the Ubuntu WSL distribution

# Get current date in MMDDYY format
$currentDate = Get-Date -Format "MMddyy"

# Create the backup filename
$backupPath = "$env:USERPROFILE\Documents\UbuntuBackup$currentDate.tar"
# Display what we're doing
Write-Host "Creating WSL Ubuntu backup..." -ForegroundColor Green
Write-Host "Backup location: $backupPath" -ForegroundColor Yellow

# Shut it down
try {
    Write-Host "Shutting down WSL."
    wsl --shutdown
} catch {
    Write-Host "SHutdown Oopsie: $($_.Exception.Message)" -ForegroundColor Red
}

# Run the WSL export command
try {
    Write-Host "Exporting Ubuntu distribution..." -ForegroundColor Blue
    wsl --export Ubuntu $backupPath
    
    if ($LASTEXITCODE -eq 0) {
        Write-Host "Backup completed successfully!" -ForegroundColor Green
        Write-Host "Backup saved to: $backupPath" -ForegroundColor Green
        
        # Display file size
        $fileInfo = Get-Item $backupPath
        $fileSizeGB = [math]::Round($fileInfo.Length / 1GB, 2)
        Write-Host "Backup size: $fileSizeGB GB" -ForegroundColor Yellow
    } else {
        Write-Host "Backup failed with exit code: $LASTEXITCODE" -ForegroundColor Red
    }
} catch {
    Write-Host "Error during backup: $($_.Exception.Message)" -ForegroundColor Red
}

# Write-Host "Press any key to continue..." -ForegroundColor Gray
# $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")