# App de controle de gastos pessoal

Leia `docs/SPEC.md` antes de qualquer tarefa. Ele tem todas as regras de negócio já decididas.

## Como trabalhar neste projeto

- Não decida regra de negócio que não está no spec. Pergunte antes. Muitas nuances de despesa, fatura e movimento já foram discutidas e têm motivo.
- Itens da seção "Em aberto" do spec (Open Finance, critério de gasto fora do normal, backup e outros) não estão decididos. Pergunte antes de assumir.
- Mostre o schema do banco e peça aprovação antes de escrever o código que depende dele.
- Os dados são financeiros: nunca deixe uma rota ou o MCP sem autenticação, e nunca guarde número completo de cartão.
- Parser de notificações: todo texto real de notificação que o usuário fornecer vira um caso de teste.
- Respostas e textos da interface em português do Brasil.
