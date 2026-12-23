# A shortcut in the administrator's interactive Bash login on VT2 only.
# Never prompt, read input or launch anything at login. No sudo policy change.
if [ -n "${BASH_VERSION:-}" ] && [ -z "${POSIXLY_CORRECT:-}" ] &&
   [ -t 0 ] && [ -t 1 ] && [ -t 2 ] && [ /dev/stdin -ef /dev/tty2 ] &&
   [ /dev/stdout -ef /dev/tty2 ] && [ /dev/stderr -ef /dev/tty2 ] &&
   [ "${EUID:-0}" -ne 0 ] && shopt -q login_shell &&
   ! command -v tvsetup >/dev/null 2>&1; then
    case "$-" in
        *i*) case " $(/usr/bin/id -nG) " in
            *" wheel "*)
                tvsetup() {
                    # Enter the fixed owner menu with a fresh sudo check.
                    # Replacing the login shell prevents leaving a command
                    # prompt on VT2 during play. No selection comes from Home.
                    if [ "$#" -ne 0 ] || [ "${BASH_SUBSHELL:-1}" -ne 0 ] ||
                       ! [ /dev/stdin -ef /dev/tty2 ] ||
                       ! [ /dev/stdout -ef /dev/tty2 ] ||
                       ! [ /dev/stderr -ef /dev/tty2 ]; then
                        printf '%s\n' 'Run tvsetup by itself on Ctrl+Alt+F2.' >&2
                        return 1
                    fi
                    exec /usr/bin/sudo -k -- /usr/bin/crux-approve-client
                }
                printf '%s\n' 'Crux Garden   Type tvsetup to review one TV app and sign out when finished.'
                ;;
        esac ;;
    esac
fi
