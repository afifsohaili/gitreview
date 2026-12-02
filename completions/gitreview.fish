# gitreview long flags: --approve --request-changes --base --context --exclude
# --no-untracked --untracked --staged --merge-base --since --diff-file --json --stat
# --no-color --theme --config --version --help
# The comments above are the sync anchor; every flag below is declared with -l.

complete -c gitreview -f

complete -c gitreview -n "not __fish_seen_subcommand_from pr mr" -a pr -d "review a GitHub pull request"
complete -c gitreview -n "not __fish_seen_subcommand_from pr mr" -a mr -d "review a GitLab merge request"

complete -c gitreview -s h -l help -d "print this help and exit"
complete -c gitreview -l version -d "print the version and exit"
complete -c gitreview -s b -l base -r -d "what to diff against"
complete -c gitreview -s U -l context -r -d "lines of context"
complete -c gitreview -l exclude -r -d "leave a path out of the diff"
complete -c gitreview -l no-untracked -d "ignore files git does not track yet"
complete -c gitreview -l untracked -d "include files git does not track yet"
complete -c gitreview -l staged -d "review the index instead of the working tree"
complete -c gitreview -l merge-base -d "diff from the merge base with the base ref"
complete -c gitreview -l since -r -d "only commits after this date"
complete -c gitreview -l diff-file -r -d "read a patch from a file or stdin"
complete -c gitreview -l json -d "print the diff summary as JSON and exit"
complete -c gitreview -l stat -d "print one +n -n line per file with a total and exit"
complete -c gitreview -l no-color -d "keep ANSI colour out of the interface"
complete -c gitreview -l theme -r -a "dark light" -d "pick the interface theme"
complete -c gitreview -l config -r -d "read settings from this file"
complete -c gitreview -l approve -d "submit the review as an approval (pr mode)"
complete -c gitreview -l request-changes -d "submit the review requesting changes (pr mode)"
