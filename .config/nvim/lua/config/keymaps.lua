-- Keymaps are automatically loaded on the VeryLazy event
-- Default keymaps that are always set: https://github.com/LazyVim/LazyVim/blob/main/lua/lazyvim/config/keymaps.lua
-- Add any additional keymaps here

vim.keymap.set("t", "<esc><esc>", "<C-\\><C-n>")

-- Esc in Normal mode: clear multicursors, plus LazyVim's default behavior
-- (clear search highlight, stop snippet). Needed because herdr-splits takes
-- over <C-l>, which normally clears multicursors.
vim.keymap.set("n", "<esc>", function()
  local multicursorNamespace = vim.api.nvim_create_namespace("nvim.multicursor")
  vim.api.nvim_buf_clear_namespace(0, multicursorNamespace, 0, -1)
  vim.cmd("nohlsearch")
  LazyVim.cmp.actions.snippet_stop()
end, { desc = "Clear multicursors, search highlight, and snippet" })

-- Copy relative path to system clipboard with notification
vim.keymap.set("n", "<leader>cF", function()
  local path = vim.fn.expand("%")
  vim.fn.setreg("+", path)
  vim.notify("Copied relative path: " .. path, vim.log.levels.INFO)
end, { silent = true, desc = "Copy relative path to clipboard" })

-- Copy absolute path to system clipboard with notification
vim.keymap.set("n", "<leader>cf", function()
  local path = vim.fn.expand("%:p")
  vim.fn.setreg("+", path)
  vim.notify("Copied absolute path: " .. path, vim.log.levels.INFO)
end, { silent = true, desc = "Copy absolute path to clipboard" })

vim.keymap.set("i", "<M-h>", "<Left>", { noremap = true, silent = true })
vim.keymap.set("i", "<M-l>", "<Right>", { noremap = true, silent = true })
