#!/bin/bash

if type update-alternatives 2>/dev/null >&1; then
    # Remove previous link if it doesn't use update-alternatives
    if [ -L '/usr/bin/${executable}' -a -e '/usr/bin/${executable}' -a "`readlink '/usr/bin/${executable}'`" != '/etc/alternatives/${executable}' ]; then
        rm -f '/usr/bin/${executable}'
    fi
    update-alternatives --install '/usr/bin/${executable}' '${executable}' '/opt/${sanitizedProductName}/${executable}' 100 || ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
else
    ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
fi

# SUID chrome-sandbox for Electron 5+
chmod 4755 '/opt/${sanitizedProductName}/chrome-sandbox' || true

if hash update-mime-database 2>/dev/null; then
    update-mime-database /usr/share/mime || true
fi

if hash update-desktop-database 2>/dev/null; then
    update-desktop-database /usr/share/applications || true
fi

# 为每个已有用户创建桌面图标，尊重 XDG_DESKTOP_DIR 配置
desktop_entry="/usr/share/applications/${executable}.desktop"
if [ -f "$desktop_entry" ]; then
    # 新用户首次登录时也带上桌面图标
    if [ -d /etc/skel ]; then
        mkdir -p /etc/skel/Desktop
        cp -f "$desktop_entry" /etc/skel/Desktop/S3Brow.desktop
        chmod 755 /etc/skel/Desktop/S3Brow.desktop
    fi

    for home_dir in /home/* /root; do
        [ -d "$home_dir" ] || continue
        owner=$(stat -c '%U' "$home_dir" 2>/dev/null) || continue
        group=$(stat -c '%G' "$home_dir" 2>/dev/null) || continue
        [ -n "$owner" ] && [ -n "$group" ] || continue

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

        if [ "$(id -u)" -eq 0 ]; then
            [ -d "$desktop_dir" ] || install -d -o "$owner" -g "$group" "$desktop_dir" || continue
        else
            mkdir -p "$desktop_dir" || continue
        fi
        shortcut="$desktop_dir/S3Brow.desktop"
        cp -f "$desktop_entry" "$shortcut" || continue
        if [ "$(id -u)" -eq 0 ]; then
            chown "$owner:$group" "$shortcut"
        fi
        chmod 755 "$shortcut"
        if command -v gio >/dev/null 2>&1 && command -v runuser >/dev/null 2>&1; then
            runuser -u "$owner" -- gio set "$shortcut" metadata::trusted true >/dev/null 2>&1 || true
        fi
    done
fi
