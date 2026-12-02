#compdef gitreview

_gitreview() {
  local -a options
  options=(
    '(-h --help)'{-h,--help}'[print this help and exit]'
    '--version[print the version and exit]'
    '(-b --base)'{-b,--base}'[what to diff against]:ref:__git_branch_names'
    '(-U --context)'{-U,--context}'[lines of context]:lines:'
    '--exclude[leave a path out of the diff]:pathspec:_files'
    '--no-untracked[ignore files git does not track yet]'
    '--untracked[include files git does not track yet]'
    '--staged[review the index instead of the working tree]'
    '--merge-base[diff from the merge base with the base ref]'
    '--since[only commits after this date]:date:'
    '--diff-file[read a patch from a file or stdin]:patch:_files'
    '--json[print the diff summary as JSON and exit]'
    '--stat[print one +n -n line per file with a total and exit]'
    '--no-color[keep ANSI colour out of the interface]'
    '--theme[pick the interface theme]:theme:(dark light)'
    '--config[read settings from this file]:file:_files'
    '--approve[submit the review as an approval (pr mode)]'
    '--request-changes[submit the review requesting changes (pr mode)]'
  )

  _arguments -s "$options[@]" \
    '1:subcommand or base:(pr mr)' \
    '2:pull request or merge request number, URL or branch:' \
    '*:pathspec:_files'
}

_gitreview "$@"
