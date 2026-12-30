void main() {
    while(true){
        System.out.print("Would you wanna play(Y/n): ");
        if(TerminalHandler.askContinue()){
            GameHandling.startGame();
        }
        else break;
    }
}