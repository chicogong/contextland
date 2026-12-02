# Security and privacy / 安全与隐私

Use an isolated Git repository for each audience. Local workspace metadata and original files are ignored by default. A shared BYOS folder can transfer bytes as soon as they are written. User-managed folders and Git repositories have their own access controls and backups.

The CLI checks relative paths, symbolic links, source digests, structured metadata and selected common credential patterns. Keep actual credentials in your system credential store. Pattern checks cannot identify every secret. Files from others are untrusted data. A machine-local actor with write access to the repository, its Git configuration or executable hooks is within the trust boundary. ACLs, disk encryption and provider security remain with the operator.

`sync --apply` requires a clean branch. Outgoing history containing private, restricted or plain Markdown knowledge requires `--allow-sensitive`. Review the destination using `git remote -v` locally. Raw Git commands and sync providers have their own behavior. Deleting a file leaves earlier commits, backups and other clones intact.

不同受众使用独立仓库。个人、家庭、团队模板提供默认分类；文件系统、Git 托管和网盘的访问权限由用户设置。同步目录可能在写入后立即传输原件。`storage orphans` 只读。报告问题时请移除真实资料、令牌和本机路径，通过 GitHub 的私密漏洞报告入口（如已启用）或维护者的私密渠道联系。
