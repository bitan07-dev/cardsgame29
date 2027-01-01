void main() {
    GameUI ui = new TerminalHandler();
    while(true){
        if(ui.askContinue()){
            GameHandling.startGame(ui);
        }
        else break;
    }
}