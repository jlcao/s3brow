#!/bin/bash

# Delete the link to the binary
if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/usr/bin/${executable}'
else
    rm -f '/usr/bin/${executable}'
fi

# 卸载时清理桌面图标
rm -f /etc/skel/Desktop/S3Brow.desktop
for home_dir in /home/* /root; do
    [ -d "$home_dir" ] || continue
    desktop_dir="$home_dir/Desktop"
    user_dirs="$home_dir/.config/user-dirs.dirs"
    if [ -f "$user_dirs" ]; then
        xdg_desktop=$(sed -n 's/^XDG_DESKTOP_DIR="\([^"]*\)"/\1/p' "$user_dirs" | head -n 1)
        if [ -n "$xdg_desktop" ]; then
            xdg_desktop=${xdg_desktop//\$HOME/$home_dir}
            case "$xdg_desktop" in
                /*) desktop_dir="$xdg_desktop" ;;
            esac
        fi
    fi
    rm -f "$desktop_dir/S3Brow.desktop"
done
