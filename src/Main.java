void main() {
    while(true){
        if(TerminalHandler.askContinue()){
            GameHandling.startGame();
        }
        else break;
    }
}