import java.lang.Math;
import java.util.ArrayList;
import java.util.Collections;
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
        int[] hands = {0,0};
        if(bid[0]==0) {
            for(int i=0;i<4;i++) {
                players[(i+currentRound)%4].handClear(cards);
            }
            TerminalHandler.sendAllPlayersPassedMsg();
            return;
        }
        int biddersTeam = bid[1]%2;
        Trump trump = players[bid[1]].setTrump();
        for(int i=0;i<4;i++) {
            players[(i+currentRound)%4].deal(cards);
        }
        int[] points = Play.play(8,currentRound%4,trump,players,used,hands);
        cards.addAll(used);
        used.clear();
        if(points[biddersTeam]>=bid[0]) {
            score[biddersTeam]++;
            if(hands[biddersTeam]==8) score[biddersTeam]++;
            TerminalHandler.sendEndMsg(true,biddersTeam,bid[0],points,score,players);
        }
        else {
            score[biddersTeam]--;
            if(hands[biddersTeam]==0) score[biddersTeam]--;
            TerminalHandler.sendEndMsg(false,biddersTeam,bid[0],points,score,players);
        }
    }
    public static void startGame() {
        cards.clear();
        for(int i=0;i<32;i++) {
            cards.add(new Card(i));
        }
        Collections.shuffle(cards);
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
