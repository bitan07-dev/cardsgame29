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

    static void startRound(GameUI ui) {
        for(int i=0;i<numberOfShuffles;i++) {
            DeckOps.cutAdd(cards);
        }
        for(int i=0;i<4;i++) {
            players[(i+currentRound)%4].deal(cards);
        }
        boolean stop = false;
        List<Card> used = new ArrayList<>();
        for(Player p : players) {
            if(p.isInvalidHand()) {
                stop = true;
                break;
            }
        }
        if(stop) {
            for(int i=0;i<4;i++) {
                players[(i+currentRound)%4].handClear(cards);
            }
            ui.sendInvalidRoundMsg();
            return;
        }
        int[] bid = Bidder.bidding(ui,players,currentRound);
        int[] hands = {0,0};
        if(bid[0]==0) {
            for(int i=0;i<4;i++) {
                players[(i+currentRound)%4].handClear(cards);
            }
            ui.sendAllPlayersPassedMsg();
            return;
        }
        int biddersTeam = bid[1]%2;
        Trump trump = players[bid[1]].setTrump(ui);
        for(int i=0;i<4;i++) {
            players[(i+currentRound)%4].deal(cards);
        }
        if (trump.isSeventhCard()) {
            Card seventh = players[bid[1]].getCard(6);
            trump.setSeventhCard(seventh, bid[1]);
        }
        for(Player p : players) {
            if(p.isInvalidHand()) {
                stop = true;
                break;
            }
        }
        if(stop) {
            for(int i=0;i<4;i++) {
                players[(i+currentRound)%4].handClear(cards);
            }
            ui.sendInvalidRoundMsg();
            return;
        }
        if (!trump.isNoTrump()) {
            int trumpCount = players[bid[1]].countSuite(trump.getSuite());
            if ((!trump.isSeventhCard() && trumpCount == 0)
                    || (trump.isSeventhCard() && trumpCount <= 1)) {
                for (int i = 0; i < 4; i++) {
                    players[(i + currentRound) % 4].handClear(cards);
                }
                ui.sendNoTrumpSuiteCancelMsg(players[bid[1]], trump.isSeventhCard());
                return;
            }
        }
        if (trump.isSeventhCard()) {
            ui.sendSeventhCardMsg(players[bid[1]], trump.getLockedCard());
        }
        int singlePlayer = -1;
        boolean singleReverse = false;
        for (int i = 0; i < 4; i++) {
            int idx = (currentRound + i) % 4;
            int mode = players[idx].askSingleHand(ui);
            if (mode != 0) {
                singlePlayer = idx;
                singleReverse = (mode == 2);
                break;
            }
        }
        if (singlePlayer != -1) {
            boolean won = Play.playSingleHand(ui, singlePlayer, singleReverse, players, used);
            for (int i = 0; i < 4; i++) {
                players[i].handClear(cards);
            }
            cards.addAll(used);
            used.clear();
            int team = singlePlayer % 2;
            if (won) {
                score[team] += 3;
            } else {
                score[team] -= 3;
            }
            ui.sendSingleHandEndMsg(won, singleReverse, players[singlePlayer], score, players);
            return;
        }
        int multiplier = 1;
        int defendingTeam = 1 - biddersTeam;
        if (players[defendingTeam].askDouble(ui, 2, bid[0])
                || players[defendingTeam + 2].askDouble(ui, 2, bid[0])) {
            multiplier = 2;
            if (players[biddersTeam].askDouble(ui, 4, bid[0])
                    || players[biddersTeam + 2].askDouble(ui, 4, bid[0])) {
                multiplier = 4;
                if (players[defendingTeam].askDouble(ui, 6, bid[0])
                        || players[defendingTeam + 2].askDouble(ui, 6, bid[0])) {
                    multiplier = 6;
                }
            }
        }
        int pairHolder = -1;
        if (!trump.isNoTrump()) {
            for (int i = 0; i < 4; i++) {
                if (players[i].hasPair(trump.getSuite())) {
                    pairHolder = i;
                    break;
                }
            }
        }
        int[] pairTeam = {-1};
        int[] points = Play.play(ui,currentRound%4,trump,players,used,hands,pairHolder,pairTeam);
        cards.addAll(used);
        used.clear();
        if (trump.checkHidden()) {
            ui.sendTrumpNeverOpenedMsg();
            return;
        }
        int target = bid[0];
        if (pairTeam[0] != -1 && hands[pairTeam[0]] > 0) {
            if (pairTeam[0] == biddersTeam) {
                target = Math.max(16, target - 4);
            } else {
                target = Math.min(28, target + 4);
            }
        }
        if(points[biddersTeam]>=target) {
            score[biddersTeam] += multiplier;
            if(hands[biddersTeam]==8) score[biddersTeam]++;
            ui.sendEndMsg(true,biddersTeam,target,points,score,players);
        }
        else {
            score[biddersTeam] -= multiplier;
            if(hands[biddersTeam]==0) score[biddersTeam]--;
            ui.sendEndMsg(false,biddersTeam,target,points,score,players);
        }
    }
    public static void startGame(GameUI ui) {
        cards.clear();
        for(int i=0;i<32;i++) {
            cards.add(new Card(i));
        }
        Collections.shuffle(cards);
        for(int i=0;i<4;i++){
            players[i]=new Player(ui.retrieveName(i));
        }
        score[0] = 0;
        score[1] = 0;
        currentRound = 0;
        while(currentRound < maxRounds
                && Math.max(score[0],score[1])<6
                && Math.min(score[0],score[1])>-6){
            startRound(ui);
            currentRound++;
        }
        int winningTeam = (score[0] > score[1]) ? 0 : (score[1] > score[0] ? 1 : -1);
        ui.sendGameOverMsg(winningTeam, score, players, currentRound);
    }
}
