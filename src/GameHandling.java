import java.lang.Math;
import java.util.ArrayList;
import java.util.List;

public class GameHandling {
    static int numberOfShuffles = 3;
    static int currentRound = 0;
    static final int maxRounds = 24;
    static int[] score = {0,0};
    static Player[] players = new Player[4];
    static List<Card> cards = new ArrayList<>();

    static void startRound() {
        for(int i=0;i<numberOfShuffles;i++) {
            DeckOps.cutAdd(cards);
        }
        for(int i=0;i<4;i++) {
            players[(i+currentRound)%4].deal(cards);
        }
        List<Card> used = new ArrayList<>();
        int[] bid = Bidder.bidding(players,currentRound);
        if(bid[0]==0) {
            for(int i=0;i<4;i++) {
                players[(i+currentRound)%4].handClear(cards);
            }
            TerminalHandler.sendAllPlayersPassedMsg();
            return;
        }
        int[] targets = new int[2];
        int biddersTeam = bid[1]%2;
        targets[biddersTeam] = bid[0];
        targets[1 - biddersTeam] = 29 - bid[0];
        Trump trump = players[bid[1]].setTrump();
        for(int i=0;i<4;i++) {
            players[(i+currentRound)%4].deal(cards);
        }
        Play.play(8,currentRound,trump,players);
    }
    public static void startGame() {
        cards.clear();
        for(int i=0;i<32;i++) {
            cards.add(new Card(i));
        }
        for(int i=0;i<4;i++){
            players[i]=new Player(TerminalHandler.retrieveName(i));
        }
        score[0] = 0;
        score[1] = 0;
        currentRound = 0;
        while(currentRound < maxRounds
                && Math.max(score[0],score[1])<6
                && Math.min(score[0],score[1])>-6){
            startRound();
            currentRound++;
        }
    }
}
