_gitreview() {
  local cur prev
  COMPREPLY=()
  cur="${COMP_WORDS[COMP_CWORD]}"
  prev="${COMP_WORDS[COMP_CWORD-1]}"

  local flags="--approve --request-changes --base --context --exclude --no-untracked --untracked --staged --merge-base --since --diff-file --json --stat --no-color --theme --config --version --help -b -U -h"

  case "${prev}" in
    --theme)
      COMPREPLY=( $(compgen -W "dark light" -- "${cur}") )
      return 0
      ;;
    --base|-b)
      COMPREPLY=( $(compgen -W "$(git for-each-ref --format='%(refname:short)' refs/heads refs/remotes 2>/dev/null)" -- "${cur}") )
      return 0
      ;;
    --config)
      COMPREPLY=( $(compgen -f -- "${cur}") )
      return 0
      ;;
    --context|-U|--since|--exclude|--diff-file)
      return 0
      ;;
  esac

  if [[ "${cur}" == -* ]]; then
    COMPREPLY=( $(compgen -W "${flags}" -- "${cur}") )
    return 0
  fi

  if [[ ${COMP_CWORD} -eq 1 ]]; then
    COMPREPLY=( $(compgen -W "pr mr $(git for-each-ref --format='%(refname:short)' refs/heads 2>/dev/null)" -- "${cur}") )
    return 0
  fi
}

complete -F _gitreview gitreview
